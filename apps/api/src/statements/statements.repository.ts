import { Injectable } from '@nestjs/common';
import {
  and, asc, desc, eq, inArray, ne, queryList, schema, sql, type FieldDef, type ListSpec, type SQL, type Tx,
} from '@sp/db';
import type {
  ListInput, ListOutput, Resolution, StatementRow, StatementWarning, Suggestion, TransactionDetail, TransactionRow, UploadRow,
} from '@sp/contracts';
import { addMoney, subMoney } from '@sp/domain';
import type { MatchTarget } from './ports';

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
  statement.status, statement.warnings, statement.booked_at, statement.version,
  (SELECT count(*)::int FROM statement_line l WHERE l.statement_id = statement.id AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION')) AS review_count`);

export const warningsOf = (raw: unknown): StatementWarning[] =>
  (Array.isArray(raw) ? raw : []).map((w: Raw, index) => ({
    index, code: w['code'] as StatementWarning['code'], row: w['row'] === null || w['row'] === undefined ? null : Number(w['row']),
    detail: str(w['detail']), resolved: Boolean(w['resolved']),
  }));

/** `opening + in - out - closing`: "0.00" when the statement adds up (business 11.4). */
export const balanceDiff = (r: { opening_balance: string; total_in: string; total_out: string; closing_balance: string }): string =>
  subMoney(subMoney(addMoney(r.opening_balance, r.total_in), r.total_out), r.closing_balance);

export type StatementWithWarnings = StatementRow & { warnings: StatementWarning[] };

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
  },
};

const TRANSACTION_COLUMNS = sql.raw(`
  statement_line.id, statement_line.statement_id, statement_line.posted_at::text AS posted_at, statement_line.direction, statement_line.amount,
  statement_line.currency, statement_line.counterparty_name, statement_line.counterparty_account, statement_line.description,
  statement_line.reference, statement_line.bank_reference, statement_line.fee, statement_line.balance_after, statement_line.resolution,
  statement_line.class, statement_line.confidence_band, statement_line.score, statement_line.evidence, statement_line.suggestions,
  statement_line.matched_customer_id, statement_line.matched_invoice_id, statement_line.decided_at, statement_line.version,
  coalesce(statement.statement_number, to_char(statement.period_to, 'MM/YYYY')) AS statement_label,
  customer.name AS customer_name`);
const TRANSACTION_FROM = sql`FROM statement_line JOIN statement ON statement.id = statement_line.statement_id LEFT JOIN customer ON customer.id = statement_line.matched_customer_id`;

export function toTransactionRow(r: Raw): TransactionRow {
  const customer = str(r['customer_name']);
  return {
    id: String(r['id']), statement_id: String(r['statement_id']), statement: String(r['statement_label']),
    posted_at: dateOnly(r['posted_at']), direction: r['direction'] as 'IN' | 'OUT', amount: String(r['amount']),
    currency: String(r['currency']).trim() as TransactionRow['currency'],
    counterparty: String(r['counterparty_name']), counterparty_account: str(r['counterparty_account']),
    description: String(r['description']), reference: str(r['reference']) ?? '',
    resolution: r['resolution'] as Resolution, class: (r['class'] ?? null) as TransactionRow['class'],
    band: (r['confidence_band'] ?? null) as TransactionRow['band'], confidence: Number(r['score'] ?? 0),
    matched: customer ?? '', matched_customer_id: str(r['matched_customer_id']), matched_invoice_id: str(r['matched_invoice_id']),
    decided_at: iso(r['decided_at']), version: Number(r['version']),
  };
}

export function toTransactionDetail(r: Raw, withAdvice: boolean): TransactionDetail {
  return {
    ...toTransactionRow(r),
    evidence: withAdvice ? ((r['evidence'] ?? []) as TransactionDetail['evidence']) : [],
    suggestions: withAdvice ? ((r['suggestions'] ?? []) as Suggestion[]) : [],
    bank_reference: str(r['bank_reference']), fee: str(r['fee']), balance_after: str(r['balance_after']),
  };
}

export type UploadInsert = { id: string; fileName: string; storageKey: string; sizeBytes: number };
export type LineInsert = typeof ln.$inferInsert;
export type LineRow = typeof ln.$inferSelect;
export type RuleWrite = { direction: 'IN' | 'OUT'; keyType: 'ACCOUNT' | 'NAME_KEY'; key: string; outcomeClass: string; customerId: string | null; status: 'TRUSTED' | 'SUGGEST' };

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
  /** What the upload panel shows: unfinished work and the last day's results. */
  async recentUploads(tx: Tx, spId: string): Promise<(typeof up.$inferSelect)[]> {
    return tx.select().from(up)
      .where(and(eq(up.spId, spId), ne(up.status, 'PENDING_UPLOAD'), sql`(${up.status} IN ('QUEUED','PROCESSING') OR ${up.updatedAt} > now() - interval '1 day')`))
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
    return raw ? { ...toStatementRow(raw), warnings: warningsOf(raw['warnings']) } : undefined;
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
  async deleteLines(tx: Tx, statementId: string): Promise<void> {
    await tx.delete(ln).where(eq(ln.statementId, statementId));
  }
  async insertStatement(tx: Tx, values: typeof st.$inferInsert): Promise<string> {
    const [row] = await tx.insert(st).values(values).returning({ id: st.id });
    return row!.id;
  }

  /* bank accounts */
  async ownAccountNumbers(tx: Tx, spId: string): Promise<string[]> {
    const rows = await tx.select({ n: schema.bankAccount.accountNumber, iban: schema.bankAccount.iban }).from(schema.bankAccount).where(eq(schema.bankAccount.spId, spId));
    return rows.flatMap((r) => (r.iban ? [r.n, r.iban] : [r.n]));
  }
  async findOrCreateAccount(tx: Tx, scope: { firmId: string; spId: string }, a: { number: string; iban: string | null; currency: string; bankName: string | null }): Promise<string> {
    const b = schema.bankAccount;
    const [hit] = await tx.select({ id: b.id }).from(b).where(and(eq(b.spId, scope.spId), eq(b.accountNumber, a.number), eq(b.currency, a.currency)));
    if (hit) return hit.id;
    const [row] = await tx.insert(b).values({
      firmId: scope.firmId, spId: scope.spId, accountNumber: a.number, iban: a.iban, currency: a.currency, bankName: a.bankName, origin: 'STATEMENT',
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
  async lineScope(tx: Tx, spId: string, target: MatchTarget): Promise<LineRow[]> {
    const base = and(eq(ln.spId, spId), inArray(ln.resolution, ['PENDING', 'REVIEW', 'REVIEW_NO_SUGGESTION']));
    const where = 'statementId' in target ? and(base, eq(ln.statementId, target.statementId))
      : 'lineIds' in target ? and(base, inArray(ln.id, target.lineIds)) : base;
    return tx.select().from(ln).where(where).orderBy(asc(ln.postedAt), asc(ln.rowIndex));
  }
  async updateLine(tx: Tx, id: string, values: Partial<typeof ln.$inferInsert>): Promise<void> {
    await tx.update(ln).set({ ...values, version: sql`${ln.version} + 1`, updatedAt: new Date() }).where(eq(ln.id, id));
  }
  listTransactions(tx: Tx, spId: string, input: ListInput, opts: { reviewOnly?: boolean } = {}): Promise<ListOutput<TransactionRow>> {
    const where: SQL[] = [sql`${ln.spId} = ${spId}`, sql`statement.status <> 'DELETED'`];
    if (opts.reviewOnly) where.push(sql`${ln.resolution} IN ('REVIEW','REVIEW_NO_SUGGESTION')`);
    return queryList(tx, TRANSACTION_LIST, input, {
      select: TRANSACTION_COLUMNS, from: TRANSACTION_FROM, where: sql.join(where, sql` AND `), mapRow: toTransactionRow,
    });
  }
  async findTransactionRaw(tx: Tx, spId: string, id: string): Promise<Raw | undefined> {
    const r = await tx.execute(sql`SELECT ${TRANSACTION_COLUMNS} ${TRANSACTION_FROM} WHERE statement_line.id = ${id} AND statement_line.sp_id = ${spId} AND statement.status <> 'DELETED'`);
    return r.rows[0] as Raw | undefined;
  }
  async findLine(tx: Tx, spId: string, id: string): Promise<LineRow | undefined> {
    const [row] = await tx.select().from(ln).where(and(eq(ln.id, id), eq(ln.spId, spId)));
    return row;
  }

  /* customers: read-only for matching (the customers slice owns writes) */
  async activeCustomers(tx: Tx, spId: string): Promise<{ id: string; name: string }[]> {
    return tx.select({ id: schema.customer.id, name: schema.customer.name }).from(schema.customer)
      .where(and(eq(schema.customer.spId, spId), sql`${schema.customer.archivedAt} IS NULL`));
  }
  async customerExists(tx: Tx, spId: string, id: string): Promise<boolean> {
    const [row] = await tx.select({ id: schema.customer.id }).from(schema.customer).where(and(eq(schema.customer.spId, spId), eq(schema.customer.id, id)));
    return !!row;
  }

  /* rules */
  async rules(tx: Tx, spId: string) {
    return tx.select().from(schema.matchRule).where(eq(schema.matchRule.spId, spId));
  }
  async upsertRule(tx: Tx, scope: { firmId: string; spId: string; actorType: 'member' | 'sp_user'; actorId: string | null; lineId: string }, w: RuleWrite): Promise<string> {
    const r = schema.matchRule;
    const [hit] = await tx.select().from(r).where(and(eq(r.spId, scope.spId), eq(r.direction, w.direction), eq(r.keyType, w.keyType), eq(r.key, w.key)));
    if (hit) {
      await tx.update(r).set({
        outcomeClass: w.outcomeClass, customerId: w.customerId, status: w.status, confirmations: sql`${r.confirmations} + 1`,
        version: sql`${r.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId,
      }).where(eq(r.id, hit.id));
      return hit.id;
    }
    const [row] = await tx.insert(r).values({
      firmId: scope.firmId, spId: scope.spId, direction: w.direction, keyType: w.keyType, key: w.key, outcomeClass: w.outcomeClass,
      customerId: w.customerId, status: w.status, createdFromLineId: scope.lineId, createdByActorType: scope.actorType,
      createdBy: scope.actorId, updatedBy: scope.actorId,
    }).returning({ id: r.id });
    return row!.id;
  }
  async recordRuleHit(tx: Tx, id: string): Promise<void> {
    const r = schema.matchRule;
    await tx.update(r).set({ hits: sql`${r.hits} + 1`, lastHitAt: new Date() }).where(eq(r.id, id));
  }
  /** Undoing a human decision also withdraws the trust of the rule it taught, or the engine would re-apply the line at once. */
  async reverseRulesFromLine(tx: Tx, lineId: string): Promise<void> {
    const r = schema.matchRule;
    await tx.update(r).set({ reversals: sql`${r.reversals} + 1`, status: 'SUGGEST', version: sql`${r.version} + 1`, updatedAt: new Date() }).where(eq(r.createdFromLineId, lineId));
  }
  /** Undoing an automatic decision lowers the rule's trust: it only suggests until a human confirms it again (12.4.3). */
  async reverseRule(tx: Tx, id: string): Promise<void> {
    const r = schema.matchRule;
    await tx.update(r).set({ reversals: sql`${r.reversals} + 1`, status: 'SUGGEST', version: sql`${r.version} + 1`, updatedAt: new Date() }).where(eq(r.id, id));
  }
}
