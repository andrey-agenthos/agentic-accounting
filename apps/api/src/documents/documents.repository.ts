import { Injectable } from '@nestjs/common';
import type { DocumentFailure, DocumentRow, DocumentStatus, Extraction, ListInput, ListOutput } from '@sp/contracts';
import { and, eq, queryList, schema, sql, type FieldDef, type ListSpec, type Tx } from '@sp/db';

const d = schema.document;
const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });
type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());

export const DOCUMENT_LIST: ListSpec = {
  idExpr: sql`document.id`,
  defaultSort: [{ field: 'created_at', direction: 'desc' }],
  fields: {
    created_at: f({ type: 'date', pgType: 'date', expr: sql`document.created_at`, sortable: true }),
    file_name: f({ type: 'text', pgType: 'text', expr: sql`document.file_name`, sortExpr: sql`document.file_name`, sortable: true }),
    kind: f({ type: 'enum', pgType: 'text', expr: sql`document.kind`, sortExpr: sql`document.kind`, sortable: true }),
    status: f({ type: 'enum', pgType: 'text', expr: sql`document.status`, sortExpr: sql`document.status`, sortable: true }),
    credits_charged: f({ type: 'number', pgType: 'integer', expr: sql`document.credits_charged`, sortable: true }),
  },
};

const COLUMNS = sql.raw(`document.id, document.kind, document.file_name, document.status, document.failure_reason, document.mime, document.page_count,
  document.credits_charged, document.source, document.duplicate_of, document.created_at, document.scanned_at, document.version,
  (SELECT name FROM "user" u WHERE u.id = document.created_by) AS uploaded_by`);

export function toDocumentRow(r: Raw): DocumentRow {
  return {
    id: String(r['id']), kind: r['kind'] as DocumentRow['kind'], file_name: String(r['file_name']), status: r['status'] as DocumentStatus,
    failure_reason: (r['failure_reason'] ?? null) as DocumentFailure | null, mime: str(r['mime']), page_count: r['page_count'] === null ? null : Number(r['page_count']),
    credits_charged: Number(r['credits_charged']), source: (r['source'] ?? null) as DocumentRow['source'], duplicate_of: str(r['duplicate_of']),
    uploaded_by: str(r['uploaded_by']), created_at: iso(r['created_at'])!, scanned_at: iso(r['scanned_at']), version: Number(r['version']),
  };
}

export type DocumentFull = typeof d.$inferSelect;

@Injectable()
export class DocumentsRepository {
  list(tx: Tx, spId: string, input: ListInput): Promise<ListOutput<DocumentRow>> {
    return queryList(tx, DOCUMENT_LIST, input, {
      select: COLUMNS, from: sql`FROM document`,
      where: sql`document.sp_id = ${spId} AND document.status NOT IN ('PENDING_UPLOAD','DISCARDED')`, mapRow: toDocumentRow,
    });
  }
  async row(tx: Tx, spId: string, id: string): Promise<DocumentRow | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} FROM document WHERE document.id = ${id} AND document.sp_id = ${spId}`);
    return r.rows[0] ? toDocumentRow(r.rows[0] as Raw) : undefined;
  }
  async find(tx: Tx, spId: string, id: string): Promise<DocumentFull | undefined> {
    const [row] = await tx.select().from(d).where(and(eq(d.id, id), eq(d.spId, spId)));
    return row;
  }
  async insert(tx: Tx, scope: { firmId: string; spId: string; actorId: string | null }, rows: { id: string; kind: string; fileName: string; storageKey: string; sizeBytes: number }[]): Promise<void> {
    await tx.insert(d).values(rows.map((r) => ({ ...r, firmId: scope.firmId, spId: scope.spId, createdBy: scope.actorId, updatedBy: scope.actorId })));
  }
  async set(tx: Tx, id: string, values: Partial<typeof d.$inferInsert>): Promise<void> {
    await tx.update(d).set({ ...values, version: sql`${d.version} + 1`, updatedAt: new Date() }).where(eq(d.id, id));
  }
  /** Updates only when the caller saw the current version; false means somebody else changed it. */
  async setIfVersion(tx: Tx, id: string, version: number, values: Partial<typeof d.$inferInsert>): Promise<boolean> {
    const r = await tx.update(d).set({ ...values, version: sql`${d.version} + 1`, updatedAt: new Date() }).where(and(eq(d.id, id), eq(d.version, version))).returning({ id: d.id });
    return r.length === 1;
  }
  /** A live document with the same content (business 9.4): not failed, duplicate or discarded. */
  async liveWithHash(tx: Tx, spId: string, sha: string, exceptId: string): Promise<string | undefined> {
    const r = await tx.execute(sql`SELECT id FROM document WHERE sp_id = ${spId} AND sha256 = ${sha} AND id <> ${exceptId}
      AND status NOT IN ('PENDING_UPLOAD','FAILED','DUPLICATE','DISCARDED') ORDER BY created_at LIMIT 1`);
    return (r.rows[0] as { id: string } | undefined)?.id;
  }
  async confirmedDuplicate(tx: Tx, spId: string, kind: string, counterparty: string, number: string, exceptId: string): Promise<string | undefined> {
    const r = await tx.execute(sql`SELECT id FROM document WHERE sp_id = ${spId} AND kind = ${kind} AND status = 'CONFIRMED' AND id <> ${exceptId}
      AND lower(reviewed->>'counterparty_name') = lower(${counterparty}) AND reviewed->>'number' = ${number} LIMIT 1`);
    return (r.rows[0] as { id: string } | undefined)?.id;
  }
  async customerByTaxOrName(tx: Tx, spId: string, taxId: string | null, nameKey: string | null): Promise<string | null> {
    if (taxId) {
      const r = await tx.execute(sql`SELECT id FROM customer WHERE sp_id = ${spId} AND tax_id = ${taxId} AND archived_at IS NULL LIMIT 1`);
      if (r.rows[0]) return (r.rows[0] as { id: string }).id;
    }
    if (nameKey) {
      const r = await tx.execute(sql`SELECT id FROM customer WHERE sp_id = ${spId} AND name_key = ${nameKey} AND archived_at IS NULL LIMIT 1`);
      if (r.rows[0]) return (r.rows[0] as { id: string }).id;
    }
    return null;
  }
  async history(tx: Tx, id: string): Promise<{ at: string; reason: string; delta: number; member: string | null }[]> {
    const r = await tx.execute(sql`SELECT l.created_at, l.reason, l.delta, (SELECT name FROM "user" u WHERE u.id = l.member_id) AS member
      FROM credit_ledger l WHERE l.document_id = ${id} ORDER BY l.created_at, l.id`);
    return (r.rows as Raw[]).map((x) => ({ at: iso(x['created_at'])!, reason: String(x['reason']), delta: Number(x['delta']), member: str(x['member']) }));
  }
  async userName(tx: Tx, id: string | null): Promise<string | null> {
    if (!id) return null;
    const r = await tx.execute(sql`SELECT name FROM "user" WHERE id = ${id}`);
    return str((r.rows[0] as Raw | undefined)?.['name']);
  }
}

export const extractionOf = (raw: unknown): Extraction | null => (raw && typeof raw === 'object' ? (raw as Extraction) : null);
