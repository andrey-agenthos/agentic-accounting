import { Injectable } from '@nestjs/common';
import {
  and, asc, desc, eq, inArray, ne, or, queryList, schema, sql, type FieldDef, type ListSpec, type SQL, type Tx,
} from '@sp/db';
import type {
  FirmTransactionRow, FirmTransactionsSummary, LineQueue, ListInput, ListOutput, Resolution, StatementDetail, StatementRow, StatementWarning, Suggestion, TransactionDetail, TransactionRow, UploadRow,
} from '@sp/contracts';
import { addMoney, subMoney } from '@sp/domain';

const st = schema.statement;
const ln = schema.statementLine;
const up = schema.statementUpload;

const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });
type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));
const dateOnly = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v));

/* ---------------- statements ---------------- */

export const STATEMENT_LIST: ListSpec = {
  idExpr: sql`${st.id}`,
  defaultSort: [{ field: 'period_to', direction: 'desc' }],
  fields: {
    period_to: f({ type: 'date', pgType: 'date', expr: sql`${st.periodTo}`, sortable: true }),
    period_from: f({ type: 'date', pgType: 'date', expr: sql`${st.periodFrom}`, sortable: true }),
    statement_number: f({ type: 'text', pgType: 'text', expr: sql`${st.statementNumber}`, sortExpr: sql`coalesce(${st.statementNumber}, '')`, sortable: true }),
    account_number: f({ type: 'text', pgType: 'text', expr: sql`${st.accountNumber}` }),
    status: f({ type: 'enum', pgType: 'text', expr: sql`${st.status}`, sortExpr: sql`${st.status}`, sortable: true }),
    line_count: f({ type: 'number', pgType: 'integer', expr: sql`${st.lineCount}`, sortable: true }),
  },
};

const STATEMENT_COLUMNS = sql.raw(`
  statement.id, statement.file_name, statement.bank_name, statement.account_number, statement.iban, statement.statement_number,
  statement.period_from::text AS period_from, statement.period_to::text AS period_to, statement.currency,
  statement.opening_balance, statement.closing_balance, statement.total_in, statement.total_out, statement.line_count,
  statement.status, statement.warnings, statement.booked_at, statement.version, statement.duplicate_check, statement.duplicate_of,
  (SELECT count(*)::int FROM statement_line l WHERE l.statement_id = statement.id AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION')) AS review_count`);

export const warningsOf = (raw: unknown): StatementWarning[] =>
  (Array.isArray(raw) ? raw : []).map((w: Raw, index) => ({
    index, code: w['code'] as StatementWarning['code'], row: w['row'] === null || w['row'] === undefined ? null : Number(w['row']),
    detail: str(w['detail']), resolved: Boolean(w['resolved']),
  }));

/** `opening + in - out - closing`: "0.00" when the statement adds up (business 11.4). */
export const balanceDiff = (r: { opening_balance: string; total_in: string; total_out: string; closing_balance: string }): string =>
  subMoney(subMoney(addMoney(r.opening_balance, r.total_in), r.total_out), r.closing_balance);

export type DuplicateCheck = 'PENDING' | 'CLEAR' | 'OPEN' | null;
export type DuplicateRef = { statement_id: string; kind: string };
export type StatementWithWarnings = StatementRow & { warnings: StatementWarning[]; duplicateCheck: DuplicateCheck; duplicateOf: DuplicateRef[] };
/** A statement that is not deleted, with what ties it to a provider document. */
export type LiveStatement = {
  id: string; status: string; documentId: string | null; jobId: string | null; source: string; countedWith: string[]; duplicateCheck: DuplicateCheck;
  periodFrom: string; periodTo: string; statementNumber: string | null; currency: string;
};

export function toStatementRow(r: Raw): StatementRow {
  const row = {
    id: String(r['id']), file_name: String(r['file_name']), bank_name: str(r['bank_name']), account_number: String(r['account_number']),
    iban: str(r['iban']), statement_number: str(r['statement_number']), period_from: dateOnly(r['period_from']), period_to: dateOnly(r['period_to']),
    currency: String(r['currency']).trim() as StatementRow['currency'],
    opening_balance: String(r['opening_balance']), closing_balance: String(r['closing_balance']),
    total_in: String(r['total_in']), total_out: String(r['total_out']),
    line_count: Number(r['line_count']), status: r['status'] as StatementRow['status'],
    open_warnings: warningsOf(r['warnings']).filter((w) => !w.resolved).length,
    review_count: Number(r['review_count']), booked_at: iso(r['booked_at']), version: Number(r['version']),
  };
  return { ...row, balance_diff: balanceDiff(row) };
}

/* ---------------- transactions ---------------- */

const searchExpr = sql`f_unaccent(lower(${ln.counterpartyName} || ' ' || ${ln.description} || ' ' || coalesce(${ln.reference}, '')))`;

export const TRANSACTION_LIST: ListSpec = {
  idExpr: sql`${ln.id}`,
  searchExpr,
  defaultSort: [{ field: 'posted_at', direction: 'desc' }],
  fields: {
    posted_at: f({ type: 'date', pgType: 'date', expr: sql`${ln.postedAt}`, sortable: true }),
    counterparty: f({ type: 'text', pgType: 'text', expr: sql`${ln.counterpartyName}`, sortExpr: sql`lower(${ln.counterpartyName}) COLLATE sp_text`, sortable: true }),
    description: f({ type: 'text', pgType: 'text', expr: sql`${ln.description}`, sortExpr: sql`lower(${ln.description}) COLLATE sp_text`, sortable: true }),
    reference: f({ type: 'text', pgType: 'text', expr: sql`${ln.reference}` }),
    amount: f({ type: 'money', pgType: 'numeric', expr: sql`${ln.amount}`, currency: sql`${ln.currency}`, sortable: true }),
    direction: f({ type: 'enum', pgType: 'text', expr: sql`${ln.direction}`, sortExpr: sql`${ln.direction}`, sortable: true }),
    resolution: f({ type: 'enum', pgType: 'text', expr: sql`${ln.resolution}`, sortExpr: sql`${ln.resolution}`, sortable: true }),
    confidence: f({ type: 'number', pgType: 'integer', expr: sql`coalesce(${ln.score}, 0)`, sortable: true }),
    statement_id: f({ type: 'enum', pgType: 'text', expr: sql`${ln.statementId}::text` }),
    review_type: f({ type: 'enum', pgType: 'text', expr: sql`${ln.reviewType}`, sortExpr: sql`${ln.reviewType}`, sortable: true }),
    ask_sp: f({ type: 'boolean', pgType: 'boolean', expr: sql`${ln.askSp}` }),
  },
};

/** `category_id`: once a line made its expense, the expense says the category; before that the decision on the line does (business 12.5.2). */
const TRANSACTION_COLUMNS = sql.raw(`
  statement_line.id, statement_line.statement_id, statement_line.posted_at::text AS posted_at, statement_line.direction, statement_line.amount,
  statement_line.currency, statement_line.counterparty_name, statement_line.counterparty_account, statement_line.description,
  statement_line.reference, statement_line.bank_reference, statement_line.fee, statement_line.balance_after, statement_line.resolution,
  statement_line.class, statement_line.confidence_band, statement_line.score, statement_line.evidence, statement_line.suggestions,
  statement_line.matched_customer_id, statement_line.matched_invoice_id, statement_line.decided_at, statement_line.review_type, statement_line.ask_sp, statement_line.version,
  statement_line.allocations,
  CASE WHEN statement_line.direction = 'OUT' AND statement_line.resolution IN ('AUTO','CONFIRMED','MANUAL') THEN (
    SELECT CASE
      WHEN x.id IS NOT NULL THEN coalesce(x.category_id::text, x.system_category)
      WHEN statement_line.class = 'EXPENSE' THEN coalesce(statement_line.category_id::text, statement_line.system_category)
      WHEN statement_line.class = 'BANK_FEE' THEN 'SYS_BANK'
      WHEN statement_line.class IN ('CONTRIBUTION_PAYMENT','INCOME_TAX_PAYMENT') THEN 'SYS_TAXES' END
    FROM (SELECT 1) one LEFT JOIN expense x ON x.statement_line_id = statement_line.id) END AS category_id,
  coalesce(statement.statement_number, to_char(statement.period_to, 'MM/YYYY')) AS statement_label,
  customer.name AS customer_name`);
const TRANSACTION_FROM = sql`FROM statement_line JOIN statement ON statement.id = statement_line.statement_id LEFT JOIN customer ON customer.id = statement_line.matched_customer_id`;

/** An obligation payment is linked to its month(s): "10/2026", "01/2026, 02/2026". */
const obligationLabel = (r: Raw): string | null => {
  if (r['class'] !== 'CONTRIBUTION_PAYMENT' && r['class'] !== 'INCOME_TAX_PAYMENT') return null;
  const periods = ((r['allocations'] ?? []) as { period?: string }[]).flatMap((a) => (a.period ? [`${a.period.slice(5, 7)}/${a.period.slice(0, 4)}`] : []));
  return periods.length > 0 ? [...new Set(periods)].join(', ') : null;
};

export function toTransactionRow(r: Raw): TransactionRow {
  const customer = str(r['customer_name']) ?? obligationLabel(r);
  return {
    id: String(r['id']), statement_id: String(r['statement_id']), statement: String(r['statement_label']),
    posted_at: dateOnly(r['posted_at']), direction: r['direction'] as 'IN' | 'OUT', amount: String(r['amount']),
    currency: String(r['currency']).trim() as TransactionRow['currency'],
    counterparty: String(r['counterparty_name']), counterparty_account: str(r['counterparty_account']),
    description: String(r['description']), reference: str(r['reference']) ?? '',
    resolution: r['resolution'] as Resolution, class: (r['class'] ?? null) as TransactionRow['class'],
    band: (r['confidence_band'] ?? null) as TransactionRow['band'], confidence: Number(r['score'] ?? 0),
    matched: customer ?? '', matched_customer_id: str(r['matched_customer_id']), matched_invoice_id: str(r['matched_invoice_id']),
    category_id: str(r['category_id']), decided_at: iso(r['decided_at']), review_type: (r['review_type'] ?? null) as TransactionRow['review_type'], ask_sp: Boolean(r['ask_sp']),
    version: Number(r['version']),
  };
}

export function toTransactionDetail(r: Raw, withAdvice: boolean): TransactionDetail {
  return {
    ...toTransactionRow(r),
    evidence: withAdvice ? ((r['evidence'] ?? []) as TransactionDetail['evidence']) : [],
    // Suggestions stored before obligation payments existed have no `obligations`, older ones no `category_id`.
    suggestions: withAdvice ? ((r['suggestions'] ?? []) as Suggestion[]).map((s) => ({ ...s, obligations: s.obligations ?? [], category_id: s.category_id ?? null })) : [],
    bank_reference: str(r['bank_reference']), fee: str(r['fee']), balance_after: str(r['balance_after']),
  };
}

/* ---------------- firm-wide lines (business 12.5.5) ---------------- */

/** One formula for the work-queue state, shared by the list, its filter and the summary. */
const QUEUE_EXPR = sql.raw(`CASE
  WHEN statement_line.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION') AND statement_line.ask_sp THEN 'WAITING_SP'
  WHEN statement_line.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION') THEN 'NEEDS_REVIEW'
  WHEN statement_line.resolution = 'PENDING' THEN 'PENDING'
  WHEN statement_line.resolution IN ('IGNORED','SKIPPED_OVERLAP') THEN 'IGNORED'
  ELSE 'MATCHED' END`);

/**
 * An open line the engine found nothing for carries no review type; the question it asks is still clear from the
 * direction (an inflow without an invoice, an outflow without a category), the same fallback as a stale proposal.
 */
const REVIEW_TYPE_EXPR = sql.raw(`coalesce(statement_line.review_type, CASE
  WHEN statement_line.resolution NOT IN ('REVIEW','REVIEW_NO_SUGGESTION') THEN NULL
  WHEN statement_line.direction = 'IN' THEN 'IN_UNKNOWN' ELSE 'OUT_CATEGORY' END)`);

export const FIRM_TRANSACTION_LIST: ListSpec = {
  ...TRANSACTION_LIST,
  searchExpr: sql`f_unaccent(lower(sp.name || ' ' || ${ln.counterpartyName} || ' ' || ${ln.description} || ' ' || coalesce(${ln.reference}, '')))`,
  fields: {
    ...TRANSACTION_LIST.fields,
    sp_id: f({ type: 'enum', pgType: 'text', expr: sql`${ln.spId}::text` }),
    sp_name: f({ type: 'text', pgType: 'text', expr: sql`sp.name`, sortExpr: sql`lower(sp.name) COLLATE sp_text`, sortable: true }),
    review_type: f({ type: 'enum', pgType: 'text', expr: REVIEW_TYPE_EXPR, sortExpr: REVIEW_TYPE_EXPR, sortable: true }),
    queue: f({ type: 'enum', pgType: 'text', expr: QUEUE_EXPR, sortExpr: QUEUE_EXPR, sortable: true }),
    blocks_send: f({ type: 'boolean', pgType: 'boolean', expr: sql`${ln.resolution} IN ('REVIEW','REVIEW_NO_SUGGESTION')` }),
  },
};
const FIRM_TRANSACTION_COLUMNS = sql`${TRANSACTION_COLUMNS}, statement_line.sp_id, sp.name AS sp_name, ${QUEUE_EXPR} AS queue, ${REVIEW_TYPE_EXPR} AS firm_review_type`;
const FIRM_TRANSACTION_FROM = sql`${TRANSACTION_FROM} JOIN sp ON sp.id = statement_line.sp_id`;

/** Which SPs a member sees firm-wide: the overview's rule (active and paused SPs; an ACCOUNTANT only assigned ones). */
function firmLineScope(assignedTo: string | undefined): SQL {
  const where: SQL[] = [sql`statement.status <> 'DELETED'`, sql`sp.status IN ('ACTIVE','PAUSED')`];
  if (assignedTo) where.push(sql`sp.id IN (SELECT sp_id FROM sp_assignment WHERE user_id = ${assignedTo})`);
  return sql.join(where, sql` AND `);
}

export function toFirmTransactionRow(r: Raw): FirmTransactionRow {
  return {
    ...toTransactionRow(r), review_type: (r['firm_review_type'] ?? null) as FirmTransactionRow['review_type'],
    sp_id: String(r['sp_id']), sp_name: String(r['sp_name']), queue: r['queue'] as LineQueue,
  };
}

export type UploadInsert = { id: string; fileName: string; storageKey: string; sizeBytes: number };
export type LineInsert = typeof ln.$inferInsert;
export type LineRow = typeof ln.$inferSelect;

/** The only place that touches the statements tables (tech spec 02 §2.1). Tenant isolation is RLS; the SP is explicit. */
@Injectable()
export class StatementsRepository {
  /* uploads */
  async insertUploads(tx: Tx, scope: { firmId: string; spId: string; actorId: string | null }, items: UploadInsert[]): Promise<void> {
    await tx.insert(up).values(items.map((i) => ({ ...i, firmId: scope.firmId, spId: scope.spId, createdBy: scope.actorId, updatedBy: scope.actorId })));
  }
  async findUpload(tx: Tx, spId: string, id: string) {
    const [row] = await tx.select().from(up).where(and(eq(up.id, id), eq(up.spId, spId)));
    return row;
  }
  async setUpload(tx: Tx, id: string, values: Partial<typeof up.$inferInsert>): Promise<void> {
    await tx.update(up).set({ ...values, updatedAt: new Date() }).where(eq(up.id, id));
  }
  async hasLiveUploadWithHash(tx: Tx, spId: string, sha: string, excludeId: string): Promise<boolean> {
    const [row] = await tx.select({ id: up.id }).from(up)
      .where(and(eq(up.spId, spId), eq(up.sha256, sha), ne(up.id, excludeId), inArray(up.status, ['QUEUED', 'PROCESSING', 'COMPLETED']))).limit(1);
    return !!row;
  }
  async liveUploadWithHash(tx: Tx, spId: string, sha: string): Promise<string | undefined> {
    const [row] = await tx.select({ id: up.id }).from(up)
      .where(and(eq(up.spId, spId), eq(up.sha256, sha), inArray(up.status, ['QUEUED', 'PROCESSING', 'COMPLETED']))).limit(1);
    return row?.id;
  }
  /** What the upload panel shows: unfinished work and the last day's results. */
  async recentUploads(tx: Tx, spId: string): Promise<(typeof up.$inferSelect)[]> {
    return tx.select().from(up)
      .where(and(eq(up.spId, spId), sql`${up.status} NOT IN ('PENDING_UPLOAD','DELETED')`, sql`(${up.status} IN ('QUEUED','PROCESSING') OR ${up.updatedAt} > now() - interval '1 day')`))
      .orderBy(desc(up.createdAt)).limit(50);
  }
  toUploadRow(r: typeof up.$inferSelect, queuePosition: number | null): UploadRow {
    return {
      id: r.id, file_name: r.fileName, status: r.status as UploadRow['status'], failure_reason: (r.failureReason ?? null) as UploadRow['failure_reason'],
      queue_position: r.status === 'QUEUED' ? queuePosition : null, statement_count: r.statementCount, created_at: r.createdAt.toISOString(),
    };
  }

  /* statements */
  list(tx: Tx, spId: string, input: ListInput): Promise<ListOutput<StatementRow>> {
    return queryList(tx, STATEMENT_LIST, input, {
      select: STATEMENT_COLUMNS, from: sql`FROM statement`,
      where: sql`${st.spId} = ${spId} AND ${st.status} <> 'DELETED'`, mapRow: toStatementRow,
    });
  }
  async findStatement(tx: Tx, spId: string, id: string): Promise<StatementWithWarnings | undefined> {
    const r = await tx.execute(sql`SELECT ${STATEMENT_COLUMNS} FROM statement WHERE statement.id = ${id} AND statement.sp_id = ${spId} AND statement.status <> 'DELETED'`);
    const raw = r.rows[0] as Raw | undefined;
    return raw ? {
      ...toStatementRow(raw), warnings: warningsOf(raw['warnings']),
      duplicateCheck: (raw['duplicate_check'] ?? null) as DuplicateCheck, duplicateOf: (raw['duplicate_of'] ?? []) as DuplicateRef[],
    } : undefined;
  }

  /* duplicates (business 11.5) */
  /** Locked, so two passes over one SP take turns. */
  async liveForDuplicates(tx: Tx, spId: string): Promise<LiveStatement[]> {
    const r = await tx.execute(sql`SELECT s.id, s.status, s.provider_document_id AS "documentId", u.provider_job_id AS "jobId", u.source, to_json(s.counted_with) AS "countedWith", s.duplicate_check AS "duplicateCheck",
        s.period_from::text AS "periodFrom", s.period_to::text AS "periodTo", s.statement_number AS "statementNumber", trim(s.currency) AS currency
      FROM statement s JOIN statement_upload u ON u.id = s.upload_id
      WHERE s.sp_id = ${spId} AND s.status IN ('PARSED','BOOKED') ORDER BY s.period_to, s.created_at, s.id FOR UPDATE OF s`);
    return r.rows as LiveStatement[];
  }
  /** Not a user's change: the version stays. */
  async setDuplicateCheck(tx: Tx, id: string, check: 'CLEAR' | 'OPEN', duplicateOf: readonly DuplicateRef[]): Promise<void> {
    await tx.update(st).set({ duplicateCheck: check, duplicateCheckedAt: new Date(), duplicateOf: [...duplicateOf] }).where(eq(st.id, id));
  }
  /** The provider did not answer: ask again in a minute. */
  async postponeDuplicateCheck(tx: Tx, ids: readonly string[]): Promise<void> {
    await tx.update(st).set({ duplicateCheckedAt: sql`now() - CASE ${st.duplicateCheck} WHEN 'OPEN' THEN interval '14 minutes' ELSE interval '0' END` }).where(inArray(st.id, [...ids]));
  }
  /** Ask at the next pass. A statement in an open pair keeps showing it until the answer is there. */
  async requestDuplicateCheck(tx: Tx, id: string): Promise<void> {
    await tx.update(st).set({ duplicateCheck: sql`coalesce(${st.duplicateCheck}, 'PENDING')`, duplicateCheckedAt: null }).where(eq(st.id, id));
  }
  /** A statement is gone: the ones it held back are asked about again. */
  async recheckHeld(tx: Tx, spId: string): Promise<void> {
    await tx.update(st).set({ duplicateCheckedAt: null }).where(and(eq(st.spId, spId), eq(st.status, 'PARSED'), eq(st.duplicateCheck, 'OPEN')));
  }
  async duplicatesOf(tx: Tx, spId: string, refs: readonly DuplicateRef[]): Promise<StatementDetail['duplicates']> {
    if (refs.length === 0) return [];
    const r = await tx.execute(sql`SELECT id, file_name, statement_number, period_from::text AS period_from, period_to::text AS period_to, status FROM statement
      WHERE sp_id = ${spId} AND status <> 'DELETED' AND id IN (${sql.join(refs.map((x) => sql`${x.statement_id}::uuid`), sql`, `)}) ORDER BY period_to, created_at, id`);
    const kind = new Map(refs.map((x) => [x.statement_id, x.kind]));
    return (r.rows as Raw[]).map((x) => ({
      statement_id: String(x['id']), file_name: String(x['file_name']), statement_number: str(x['statement_number']),
      period_from: dateOnly(x['period_from']), period_to: dateOnly(x['period_to']), status: x['status'] as StatementRow['status'],
      kind: kind.get(String(x['id'])) as StatementDetail['duplicates'][number]['kind'],
    }));
  }
  /**
   * Lines skipped because a statement that is gone now had them (business 11.5, layer 2) are open again. One statement at a
   * time: of two that both skipped a line, only the first takes it. Returns the statements that got lines back.
   */
  async reviveOverlaps(tx: Tx, spId: string): Promise<{ id: string; status: string }[]> {
    const holders = (await tx.execute(sql`SELECT s.id, s.status FROM statement s WHERE s.sp_id = ${spId} AND s.status <> 'DELETED'
      AND EXISTS (SELECT 1 FROM statement_line l WHERE l.statement_id = s.id AND l.resolution = 'SKIPPED_OVERLAP') ORDER BY s.created_at, s.id`)).rows as { id: string; status: string }[];
    const revived: { id: string; status: string }[] = [];
    for (const s of holders) {
      const r = await tx.execute(sql`UPDATE statement_line l SET resolution = 'PENDING', version = l.version + 1, updated_at = now()
        FROM statement own WHERE own.id = l.statement_id AND l.statement_id = ${s.id} AND l.resolution = 'SKIPPED_OVERLAP' AND NOT EXISTS (
          SELECT 1 FROM statement_line o JOIN statement os ON os.id = o.statement_id
          WHERE o.sp_id = ${spId} AND os.status <> 'DELETED' AND o.resolution <> 'SKIPPED_OVERLAP' AND o.id <> l.id
            AND (o.fingerprint = l.fingerprint OR (l.bank_reference IS NOT NULL AND o.bank_reference = l.bank_reference
              AND o.posted_at = l.posted_at AND o.amount = l.amount AND os.account_number = own.account_number)))
        RETURNING l.id`);
      if (r.rows.length > 0) revived.push(s);
    }
    return revived;
  }
  async summary(tx: Tx, statementId: string): Promise<Partial<Record<Resolution, number>>> {
    const r = await tx.execute(sql`SELECT resolution, count(*)::int AS n FROM statement_line WHERE statement_id = ${statementId} GROUP BY resolution`);
    return Object.fromEntries((r.rows as { resolution: Resolution; n: number }[]).map((x) => [x.resolution, x.n]));
  }
  async updateStatement(tx: Tx, spId: string, id: string, expectedVersion: number | undefined, values: Partial<typeof st.$inferInsert>): Promise<boolean> {
    const rows = await tx.update(st).set({ ...values, version: sql`${st.version} + 1`, updatedAt: new Date() })
      .where(and(eq(st.id, id), eq(st.spId, spId), expectedVersion === undefined ? undefined : eq(st.version, expectedVersion))).returning({ id: st.id });
    return rows.length === 1;
  }
  /**
   * When the last statement of a file is deleted its upload is `DELETED`: the same file can be uploaded again, and the purger
   * removes the file. The upload row is locked first, so two statements of one file deleted at once cannot miss each other.
   */
  async deleteUploadIfEmpty(tx: Tx, statementId: string): Promise<void> {
    await tx.execute(sql`SELECT u.id FROM statement_upload u JOIN statement s ON s.upload_id = u.id WHERE s.id = ${statementId} FOR UPDATE OF u`);
    await tx.execute(sql`UPDATE statement_upload u SET status = 'DELETED', updated_at = now()
      WHERE u.id = (SELECT upload_id FROM statement WHERE id = ${statementId})
        AND NOT EXISTS (SELECT 1 FROM statement s WHERE s.upload_id = u.id AND s.status <> 'DELETED')`);
  }
  async deleteLines(tx: Tx, statementId: string): Promise<void> {
    await tx.delete(ln).where(eq(ln.statementId, statementId));
  }
  async insertStatement(tx: Tx, values: typeof st.$inferInsert): Promise<string> {
    const [row] = await tx.insert(st).values(values).returning({ id: st.id });
    return row!.id;
  }

  /* bank accounts */
  async findOrCreateAccount(tx: Tx, scope: { firmId: string; spId: string }, a: { number: string; iban: string | null; currency: string; bankName: string | null }): Promise<string> {
    const b = schema.bankAccount;
    // By normalized number or IBAN plus currency (business 11.7): a manual foreign account may carry only its IBAN.
    const iban = a.iban ? a.iban.replace(/\s+/g, '').toUpperCase() : null;
    const same = iban ? or(eq(b.accountNumber, a.number), eq(b.iban, iban)) : eq(b.accountNumber, a.number);
    const [hit] = await tx.select({ id: b.id }).from(b).where(and(eq(b.spId, scope.spId), same, eq(b.currency, a.currency)));
    if (hit) return hit.id;
    const [row] = await tx.insert(b).values({
      firmId: scope.firmId, spId: scope.spId, kind: a.currency === 'BAM' ? 'DOMESTIC' : 'FOREIGN', accountNumber: a.number, iban, currency: a.currency,
      bankName: a.bankName, origin: 'STATEMENT',
    }).returning({ id: b.id });
    return row!.id;
  }

  /* lines */
  async insertLines(tx: Tx, values: LineInsert[]): Promise<void> {
    for (let i = 0; i < values.length; i += 200) await tx.insert(ln).values(values.slice(i, i + 200));
  }
  /** Fingerprints and bank references of live lines in a period (overlap detection, business 11.5). */
  async existingForOverlap(tx: Tx, spId: string, from: string, to: string): Promise<{ fingerprint: string; key: string | null }[]> {
    const r = await tx.execute(sql`
      SELECT l.fingerprint,
        CASE WHEN l.bank_reference IS NOT NULL THEN s.account_number || '|' || l.posted_at::text || '|' || l.amount::text || '|' || l.bank_reference END AS key
      FROM statement_line l JOIN statement s ON s.id = l.statement_id
      WHERE l.sp_id = ${spId} AND s.status <> 'DELETED' AND l.resolution <> 'SKIPPED_OVERLAP' AND l.posted_at BETWEEN ${from}::date AND ${to}::date`);
    return r.rows as { fingerprint: string; key: string | null }[];
  }
  listTransactions(tx: Tx, spId: string, input: ListInput, opts: { reviewOnly?: boolean; askedOnly?: boolean } = {}): Promise<ListOutput<TransactionRow>> {
    const where: SQL[] = [sql`${ln.spId} = ${spId}`, sql`statement.status <> 'DELETED'`];
    if (opts.reviewOnly || opts.askedOnly) where.push(sql`${ln.resolution} IN ('REVIEW','REVIEW_NO_SUGGESTION')`);
    if (opts.askedOnly) where.push(sql`${ln.askSp}`);
    return queryList(tx, TRANSACTION_LIST, input, {
      select: TRANSACTION_COLUMNS, from: TRANSACTION_FROM, where: sql.join(where, sql` AND `), mapRow: toTransactionRow,
    });
  }
  listFirmTransactions(tx: Tx, assignedTo: string | undefined, input: ListInput): Promise<ListOutput<FirmTransactionRow>> {
    return queryList(tx, FIRM_TRANSACTION_LIST, input, {
      select: FIRM_TRANSACTION_COLUMNS, from: FIRM_TRANSACTION_FROM, where: firmLineScope(assignedTo), mapRow: toFirmTransactionRow,
    });
  }
  async firmTransactionsSummary(tx: Tx, assignedTo: string | undefined): Promise<FirmTransactionsSummary> {
    const r = await tx.execute(sql`
      SELECT ${REVIEW_TYPE_EXPR} AS review_type, count(*)::int AS n,
        count(*) FILTER (WHERE statement_line.ask_sp)::int AS asked,
        array_agg(DISTINCT statement_line.sp_id::text) AS sps
      ${FIRM_TRANSACTION_FROM}
      WHERE ${firmLineScope(assignedTo)} AND statement_line.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION')
      GROUP BY 1`);
    const rows = r.rows as { review_type: FirmTransactionsSummary['by_type'][number]['review_type']; n: number; asked: number; sps: string[] }[];
    const sps = new Set(rows.flatMap((x) => x.sps));
    const total = rows.reduce((a, x) => a + x.n, 0);
    const asked = rows.reduce((a, x) => a + x.asked, 0);
    return {
      needs_review: total - asked, waiting_sp: asked, blocked_sps: sps.size,
      by_type: rows.map((x) => ({ review_type: x.review_type, count: x.n, own: x.n - x.asked })).sort((a, b) => b.count - a.count),
    };
  }
  /** Open lines the member has to answer (not forwarded to the SP), rolled up per entrepreneur and review type: the rows of "Čeka vas". */
  async firmOpenLinesBySp(tx: Tx, assignedTo: string | undefined): Promise<{ sp_id: string; sp_name: string; review_type: string | null; n: number; since: string | null }[]> {
    const r = await tx.execute(sql`
      SELECT statement_line.sp_id::text AS sp_id, sp.name AS sp_name, ${REVIEW_TYPE_EXPR} AS review_type, count(*)::int AS n, min(statement_line.posted_at)::text AS since
      ${FIRM_TRANSACTION_FROM}
      WHERE ${firmLineScope(assignedTo)} AND statement_line.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION') AND NOT statement_line.ask_sp
      GROUP BY 1, 2, 3 ORDER BY sp.name`);
    return r.rows as never;
  }
  async findTransactionRaw(tx: Tx, spId: string, id: string): Promise<Raw | undefined> {
    const r = await tx.execute(sql`SELECT ${TRANSACTION_COLUMNS} ${TRANSACTION_FROM} WHERE statement_line.id = ${id} AND statement_line.sp_id = ${spId} AND statement.status <> 'DELETED'`);
    return r.rows[0] as Raw | undefined;
  }
}
