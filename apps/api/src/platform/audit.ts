import { createHash } from 'node:crypto';
import { and, asc, eq, schema, sql, type Tx } from '@sp/db';
import type { ScopedContext } from './operations';

export type AuditEntry = {
  action: string;
  entity: string;
  /** Null for events that concern no single row (for example a read-only tool call). */
  entityId: string | null;
  spId?: string | null;
  before?: unknown;
  after?: unknown;
  /** Where the change came from (business 23.3); default `api`. */
  source?: 'ui' | 'api' | 'automation' | 'import' | 'mcp';
};

/** The fields a row's hash covers, in a fixed order. `at` is part of it, so the writer sets it instead of the database. */
export type ChainedRow = {
  seq: number;
  prevHash: string | null;
  at: Date;
  firmId: string;
  spId: string | null;
  actorType: string;
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  source: string;
  requestId: string | null;
};

/** JSON with sorted object keys: jsonb does not keep key order, so the hash must not depend on it. */
export function canonicalJson(value: unknown): string {
  if (value === undefined || value === null) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function auditHash(row: ChainedRow): string {
  const payload = canonicalJson([
    row.prevHash, row.seq, row.at, row.firmId, row.spId, row.actorType, row.actorId,
    row.action, row.entity, row.entityId, row.before, row.after, row.source, row.requestId,
  ]);
  return createHash('sha256').update(payload).digest('hex');
}

/** Serialises the writers of one firm until the transaction ends. */
export async function lockAuditChain(tx: Tx, firmId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`audit:${firmId}`}, 0))`);
}

/**
 * Appends one audit event in the caller's transaction, so the change and its trail commit or roll back together
 * (tech spec 02 §2.8). The event joins its firm's hash chain (tech spec 90.3): a transaction-scoped advisory lock
 * serialises writers of one firm, the next `seq` and `prev_hash` come from the firm's chain head, and `hash` seals the row.
 */
export async function recordAudit(tx: Tx, ctx: Pick<ScopedContext, 'firmId' | 'actor' | 'requestId'>, entry: AuditEntry): Promise<void> {
  await lockAuditChain(tx, ctx.firmId);
  // The head comes from its own table: an SP user's session cannot see the firm's other events (RLS), but must chain after them.
  const [last] = await tx.select({ seq: schema.auditChainHead.seq, hash: schema.auditChainHead.hash }).from(schema.auditChainHead).where(eq(schema.auditChainHead.firmId, ctx.firmId));
  const row: ChainedRow = {
    seq: (last?.seq ?? 0) + 1,
    prevHash: last?.hash ?? null,
    at: new Date(),
    firmId: ctx.firmId,
    spId: entry.spId ?? null,
    actorType: ctx.actor.type,
    actorId: ctx.actor.id ?? null,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    before: entry.before ?? null,
    after: entry.after ?? null,
    source: entry.source ?? 'api',
    requestId: ctx.requestId ?? null,
  };
  const hash = auditHash(row);
  await tx.insert(schema.auditEvent).values({ ...row, hash });
  await tx.insert(schema.auditChainHead).values({ firmId: ctx.firmId, seq: row.seq, hash })
    .onConflictDoUpdate({ target: schema.auditChainHead.firmId, set: { seq: row.seq, hash } });
}

export type ChainReport =
  | { ok: true; checked: number; head: { seq: number; hash: string } | null }
  | { ok: false; checked: number; brokenAtSeq: number; reason: 'seq_gap' | 'prev_hash_mismatch' | 'hash_mismatch' | 'head_mismatch' };

/**
 * Walks a firm's chain from its first chained row and recomputes every hash. Detects an edited field, a removed row in
 * the middle (sequence gap) and a reordered or spliced row. Rows removed from the tail are caught by comparing the last row with
 * the firm's chain head (`audit_chain_head`); the head `seq` logged by the maintenance job must never decrease (docs/runbook.md).
 */
export async function verifyAuditChain(tx: Tx, firmId: string): Promise<ChainReport> {
  const rows = await tx
    .select()
    .from(schema.auditEvent)
    .where(and(eq(schema.auditEvent.firmId, firmId), sql`${schema.auditEvent.seq} IS NOT NULL`))
    .orderBy(asc(schema.auditEvent.seq));
  let prev = null as { seq: number; hash: string } | null;
  let checked = 0;
  for (const r of rows) {
    const seq = r.seq!;
    const fail = (reason: Exclude<Extract<ChainReport, { ok: false }>['reason'], 'head_mismatch'>): ChainReport => ({ ok: false, checked, brokenAtSeq: seq, reason });
    if (seq !== (prev?.seq ?? 0) + 1) return fail('seq_gap');
    if (r.prevHash !== (prev?.hash ?? null)) return fail('prev_hash_mismatch');
    const expected = auditHash({
      seq, prevHash: r.prevHash, at: r.at, firmId: r.firmId, spId: r.spId, actorType: r.actorType, actorId: r.actorId,
      action: r.action, entity: r.entity, entityId: r.entityId, before: r.before, after: r.after, source: r.source, requestId: r.requestId,
    });
    if (r.hash !== expected) return fail('hash_mismatch');
    prev = { seq, hash: r.hash };
    checked += 1;
  }
  // The head row records where the chain ended, so rows removed from the tail show up here.
  const [head] = await tx.select().from(schema.auditChainHead).where(eq(schema.auditChainHead.firmId, firmId));
  if ((head?.seq ?? 0) !== (prev?.seq ?? 0) || (head?.hash ?? null) !== (prev?.hash ?? null)) {
    return { ok: false, checked, brokenAtSeq: (prev?.seq ?? 0) + 1, reason: 'head_mismatch' };
  }
  return { ok: true, checked, head: prev };
}
