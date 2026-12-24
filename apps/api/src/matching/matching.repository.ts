import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, queryList, schema, sql, type FieldDef, type ListSpec, type Tx } from '@sp/db';
import type { ListInput, ListOutput, RuleRow } from '@sp/contracts';
import { amountBand, PUBLIC_REVENUE_CONFIG, subMoney, type ExpectedPayment, type ManualExpense, type TwinLine, type MatchInvoice, type MatchRuleInput, type ObligationAllocation } from '@sp/domain';
import type { CategoryColumns } from '../expenses/service/expenses.service';
import type { MatchTarget } from '../statements/ports';
import type { LineRow } from '../statements/statements.repository';

/** `matching.rematch_window_days` seed (business 12.1.7). */
const REMATCH_WINDOW_DAYS = 180;

const ln = schema.statementLine;
const r = schema.matchRule;

export type RuleWrite = {
  direction: 'IN' | 'OUT'; keyType: 'ACCOUNT' | 'NAME_KEY'; key: string; outcomeClass: string; customerId: string | null; status: 'TRUSTED' | 'SUGGEST';
  /** For `EXPENSE`: the category; undefined when the decision named none (what the rule already remembers stays). */
  category?: CategoryColumns | undefined;
  /** |amount| of the line that taught the rule. */
  amount: string;
};
export type RuleScope = { firmId: string; spId: string; actorType: 'member' | 'sp_user'; actorId: string | null; lineId: string };
export type LineWithStatement = { line: LineRow; statementStatus: string };
/** An obligation allocation as stored on a line (`statement_line.allocations` of an obligation payment). */
export type StoredObligation = { obligation_id: string; kind: 'CONTRIBUTIONS' | 'INCOME_TAX'; period: string; amount: string; claim?: boolean };
export const fromStored = (a: StoredObligation): ObligationAllocation => ({ obligationId: a.obligation_id, kind: a.kind, period: a.period, amount: a.amount, claim: a.claim === true });

/** An outflow as the duplicate check sees it. */
export const twinLine = (l: LineRow): TwinLine => ({ postedAt: l.postedAt, amount: l.amount.replace('-', ''), currency: l.currency.trim(), text: `${l.counterpartyName} ${l.description}` });

const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export const RULE_LIST: ListSpec = {
  idExpr: sql`${r.id}`,
  searchExpr: sql`lower(${r.key})`,
  defaultSort: [{ field: 'created_at', direction: 'desc' }],
  fields: {
    key: f({ type: 'text', pgType: 'text', expr: sql`${r.key}`, sortExpr: sql`${r.key} COLLATE sp_text`, sortable: true }),
    direction: f({ type: 'enum', pgType: 'text', expr: sql`${r.direction}`, sortExpr: sql`${r.direction}`, sortable: true }),
    outcome_class: f({ type: 'enum', pgType: 'text', expr: sql`${r.outcomeClass}`, sortExpr: sql`${r.outcomeClass}`, sortable: true }),
    status: f({ type: 'enum', pgType: 'text', expr: sql`${r.status}`, sortExpr: sql`${r.status}`, sortable: true }),
    hits: f({ type: 'number', pgType: 'integer', expr: sql`${r.hits}`, sortable: true }),
    last_hit_at: f({ type: 'date', pgType: 'date', expr: sql`${r.lastHitAt}::date`, sortExpr: sql`${r.lastHitAt}`, sortable: true }),
    created_at: f({ type: 'date', pgType: 'date', expr: sql`${r.createdAt}::date`, sortExpr: sql`${r.createdAt}`, sortable: true }),
  },
};
const RULE_SELECT = sql.raw(`
  match_rule.id, match_rule.direction, match_rule.key_type, match_rule.key, match_rule.outcome_class, match_rule.customer_id, customer.name AS customer_name,
  coalesce(match_rule.category_id::text, match_rule.system_category) AS category_id,
  match_rule.status, match_rule.shared, match_rule.hits, match_rule.confirmations, match_rule.reversals, match_rule.last_hit_at,
  match_rule.created_by_actor_type, match_rule.confirmed_at, match_rule.amount_min, match_rule.amount_max, match_rule.created_at, match_rule.version`);
const RULE_FROM = sql`FROM match_rule LEFT JOIN customer ON customer.id = match_rule.customer_id`;

export function toRuleRow(x: Record<string, unknown>): RuleRow {
  const actor = x['created_by_actor_type'] as 'member' | 'sp_user';
  return {
    id: String(x['id']), direction: x['direction'] as 'IN' | 'OUT', key_type: x['key_type'] as RuleRow['key_type'], key: String(x['key']),
    outcome_class: x['outcome_class'] as RuleRow['outcome_class'], customer_id: str(x['customer_id']), customer_name: str(x['customer_name']), category_id: str(x['category_id']),
    status: x['status'] as RuleRow['status'], shared: Boolean(x['shared']), hits: Number(x['hits']), confirmations: Number(x['confirmations']),
    reversals: Number(x['reversals']), last_hit_at: iso(x['last_hit_at']), created_by_actor_type: actor,
    taught_by_sp_user: actor === 'sp_user' && x['confirmed_at'] === null, amount_min: str(x['amount_min']), amount_max: str(x['amount_max']),
    created_at: iso(x['created_at'])!, version: Number(x['version']),
  };
}

/** The only place the matching slice touches SQL (tech spec 02 §2.1). Line columns it writes are the matching state. */
@Injectable()
export class MatchingRepository {
  /* lines */
  async lineScope(tx: Tx, spId: string, target: MatchTarget): Promise<LineWithStatement[]> {
    const base = and(eq(ln.spId, spId), inArray(ln.resolution, ['PENDING', 'REVIEW', 'REVIEW_NO_SUGGESTION']), sql`${schema.statement.status} <> 'DELETED'`);
    const where = 'statementId' in target ? and(base, eq(ln.statementId, target.statementId))
      : 'lineIds' in target ? and(base, inArray(ln.id, target.lineIds))
        // An undone or already well-founded proposal (HIGH) waits for the human: only the uncertain ones are looked at again.
        : 'obligations' in target ? and(base, eq(ln.direction, 'OUT'), sql`trim(${ln.currency}) = 'BAM'`, sql`${ln.confidenceBand} IS DISTINCT FROM 'HIGH'`,
          target.exceptStatementId ? sql`${ln.statementId} <> ${target.exceptStatementId}` : undefined)
        : 'invoiceId' in target ? and(base, eq(ln.direction, 'IN'), sql`${ln.postedAt} >= current_date - ${REMATCH_WINDOW_DAYS}::int`) : base;
    const rows = await tx.select({ line: ln, statementStatus: schema.statement.status }).from(ln)
      .innerJoin(schema.statement, eq(schema.statement.id, ln.statementId)).where(where).orderBy(asc(ln.postedAt), asc(ln.rowIndex));
    return rows;
  }
  /** Recent inflows decided as income without an invoice, oldest first: a new invoice may be what they paid (business 12.1.7). */
  async incomeWithoutInvoice(tx: Tx, spId: string): Promise<LineWithStatement[]> {
    return tx.select({ line: ln, statementStatus: schema.statement.status }).from(ln)
      .innerJoin(schema.statement, eq(schema.statement.id, ln.statementId))
      .where(and(eq(ln.spId, spId), eq(ln.direction, 'IN'), eq(ln.class, 'INCOME_NO_INVOICE'), inArray(ln.resolution, ['AUTO', 'CONFIRMED', 'MANUAL']),
        sql`${schema.statement.status} <> 'DELETED'`, sql`${ln.postedAt} >= current_date - ${REMATCH_WINDOW_DAYS}::int`))
      .orderBy(asc(ln.postedAt), asc(ln.rowIndex));
  }
  async findLine(tx: Tx, spId: string, id: string): Promise<LineWithStatement | undefined> {
    const [row] = await tx.select({ line: ln, statementStatus: schema.statement.status }).from(ln)
      .innerJoin(schema.statement, eq(schema.statement.id, ln.statementId)).where(and(eq(ln.id, id), eq(ln.spId, spId)));
    return row;
  }
  async linesByIds(tx: Tx, spId: string, ids: readonly string[]): Promise<LineWithStatement[]> {
    return tx.select({ line: ln, statementStatus: schema.statement.status }).from(ln)
      .innerJoin(schema.statement, eq(schema.statement.id, ln.statementId)).where(and(eq(ln.spId, spId), inArray(ln.id, [...ids])));
  }
  async updateLine(tx: Tx, id: string, values: Partial<typeof ln.$inferInsert>): Promise<void> {
    await tx.update(ln).set({ ...values, version: sql`${ln.version} + 1`, updatedAt: new Date() }).where(eq(ln.id, id));
  }
  /** Decided lines of a statement that have not produced their effects yet (the statement was not booked when they were decided). */
  async decidedWithoutEffects(tx: Tx, statementId: string): Promise<LineRow[]> {
    const r = await tx.execute(sql`
      SELECT l.id FROM statement_line l
      WHERE l.statement_id = ${statementId} AND l.resolution IN ('AUTO','CONFIRMED','MANUAL') AND (
        (l.class IN ('CUSTOMER_PAYMENT','REFUND_OUT','CONTRIBUTION_PAYMENT','INCOME_TAX_PAYMENT')
          AND jsonb_array_length(l.allocations) > 0 AND NOT EXISTS (SELECT 1 FROM match_effect e WHERE e.line_id = l.id))
        -- Income without an invoice has no allocations: its effect is one income-book entry (business 13.3.1).
        OR (l.class = 'INCOME_NO_INVOICE' AND l.direction = 'IN'
          AND NOT EXISTS (SELECT 1 FROM income_entry x WHERE x.statement_line_id = l.id AND x.status = 'ACTIVE'))
        -- An outflow that is an expense: its effect is that expense (business 14.1).
        OR (l.class IN ('EXPENSE','BANK_FEE') AND l.direction = 'OUT' AND NOT EXISTS (SELECT 1 FROM match_effect e WHERE e.line_id = l.id)))
      ORDER BY l.posted_at, l.row_index`);
    const ids = (r.rows as { id: string }[]).map((x) => x.id);
    return ids.length === 0 ? [] : tx.select().from(ln).where(inArray(ln.id, ids)).orderBy(asc(ln.postedAt), asc(ln.rowIndex));
  }
  /**
   * Years whose obligations the lines may pay (business 12.1.7): the year of each line, and for a public revenue payment
   * also its tax periods and the months searched when the text names none (January pays December). Never a future year.
   */
  async taxYearsTouched(tx: Tx, spId: string, statementId?: string): Promise<number[]> {
    const r = await tx.execute(sql`
      WITH l AS (
        SELECT l.posted_at, l.tax_period_from, l.tax_period_to,
          l.direction = 'OUT' AND (l.revenue_code ~ '^71[23]' OR f_unaccent(lower(coalesce(l.counterparty_name, ''))) LIKE '%javnih prihoda%' OR (length(regexp_replace(coalesce(s.treasury_account, ''), '\\D', '', 'g')) > 5
            AND regexp_replace(coalesce(l.counterparty_account, ''), '\\D', '', 'g') = regexp_replace(s.treasury_account, '\\D', '', 'g'))) AS public
        FROM statement_line l JOIN statement st ON st.id = l.statement_id LEFT JOIN sp_settings s ON s.sp_id = l.sp_id
        WHERE l.sp_id = ${spId} AND st.status <> 'DELETED' AND l.resolution <> 'SKIPPED_OVERLAP'
          AND ${statementId ? sql`l.statement_id = ${statementId}` : sql`l.resolution IN ('PENDING','REVIEW','REVIEW_NO_SUGGESTION')`})
      SELECT DISTINCT y FROM (
        SELECT extract(year FROM posted_at)::int AS y FROM l
        UNION SELECT extract(year FROM posted_at - make_interval(months => ${PUBLIC_REVENUE_CONFIG.lookbackMonths}::int))::int FROM l WHERE public AND tax_period_from IS NULL
        UNION SELECT generate_series(extract(year FROM tax_period_from)::int, extract(year FROM coalesce(tax_period_to, tax_period_from))::int) FROM l WHERE public AND tax_period_from IS NOT NULL
      ) t WHERE y BETWEEN 2000 AND extract(year FROM now())::int ORDER BY y`);
    return (r.rows as { y: number }[]).map((x) => Number(x.y));
  }
  /** Years in which the lines of a statement changed collected income: their live income entries, refunds included. */
  async incomeYears(tx: Tx, statementId: string): Promise<number[]> {
    const r = await tx.execute(sql`SELECT DISTINCT x.year AS y FROM income_entry x JOIN statement_line l ON l.id = x.statement_line_id
      WHERE l.statement_id = ${statementId} AND x.status = 'ACTIVE' ORDER BY 1`);
    return (r.rows as { y: number }[]).map((x) => Number(x.y));
  }
  /** Expenses typed by hand that no bank line stands behind yet: a bank outflow may be one of them (business 12.3.4). */
  async manualExpenses(tx: Tx, spId: string): Promise<ManualExpense[]> {
    const r = await tx.execute(sql`SELECT id, date::text AS date, title, supplier, amount::text AS amount, trim(currency) AS currency FROM expense
      WHERE sp_id = ${spId} AND source = 'MANUAL' AND class = 'EXPENSE' AND status = 'ACTIVE' AND statement_line_id IS NULL ORDER BY date, id`);
    return (r.rows as Record<string, unknown>[]).map((x) => ({ id: String(x['id']), date: String(x['date']), title: String(x['title']), supplier: str(x['supplier']), amount: String(x['amount']), currency: String(x['currency']) }));
  }
  async lineIdsOfStatement(tx: Tx, statementId: string): Promise<string[]> {
    return (await tx.select({ id: ln.id }).from(ln).where(eq(ln.statementId, statementId))).map((x) => x.id);
  }
  /** Allocations of decided lines whose payments do not exist yet: they already reserve their invoice's balance. */
  async reservedAllocations(tx: Tx, spId: string): Promise<{ lineId: string; currency: string; allocations: { invoice_id: string; amount: string }[] }[]> {
    const rows = await tx.execute(sql`
      SELECT l.id AS line_id, l.currency, l.allocations FROM statement_line l
      WHERE l.sp_id = ${spId} AND l.resolution IN ('AUTO','CONFIRMED','MANUAL') AND l.class = 'CUSTOMER_PAYMENT'
        AND jsonb_array_length(l.allocations) > 0 AND NOT EXISTS (SELECT 1 FROM match_effect e WHERE e.line_id = l.id)`);
    return (rows.rows as { line_id: string; currency: string; allocations: { invoice_id: string; amount: string }[] }[])
      .map((x) => ({ lineId: x.line_id, currency: x.currency.trim(), allocations: x.allocations }));
  }

  /** Obligation allocations of decided lines whose payments do not exist yet: they already take their obligation's open amount. */
  async reservedObligations(tx: Tx, spId: string): Promise<{ lineId: string; allocations: ObligationAllocation[] }[]> {
    const rows = await tx.execute(sql`
      SELECT l.id AS line_id, l.allocations FROM statement_line l
      WHERE l.sp_id = ${spId} AND l.resolution IN ('AUTO','CONFIRMED','MANUAL') AND l.class IN ('CONTRIBUTION_PAYMENT','INCOME_TAX_PAYMENT')
        AND jsonb_array_length(l.allocations) > 0 AND NOT EXISTS (SELECT 1 FROM match_effect e WHERE e.line_id = l.id)`);
    return (rows.rows as { line_id: string; allocations: StoredObligation[] }[]).map((x) => ({ lineId: x.line_id, allocations: x.allocations.map(fromStored) }));
  }

  /**
   * The SP's contribution and income-tax obligations as expected payments (business 12.3.2): what is open, and what was
   * paid by hand without a bank line (a line of that amount claims it). The obligation amounts come from the taxes slice.
   */
  async expectedPayments(tx: Tx, spId: string): Promise<ExpectedPayment[]> {
    const r = await tx.execute(sql`
      SELECT o.id, o.kind, o.period_year, o.period_month, o.amount::text AS amount,
        greatest(o.amount - o.paid_amount, 0)::numeric(14,2)::text AS open,
        coalesce((SELECT sum(p.amount) FROM tax_obligation_payment p WHERE p.obligation_id = o.id AND p.source = 'MANUAL' AND p.statement_line_id IS NULL), 0)::numeric(14,2)::text AS claimable
      FROM tax_obligation o WHERE o.sp_id = ${spId} AND o.amount > 0`);
    return (r.rows as Record<string, unknown>[]).map((x) => ({
      id: String(x['id']), kind: x['kind'] as ExpectedPayment['kind'], period: `${x['period_year']}-${String(x['period_month']).padStart(2, '0')}`,
      amount: String(x['amount']), open: String(x['open']), claimable: String(x['claimable']),
    }));
  }
  /** The SP's public revenue (treasury) account from its settings; a payment to it is public revenue. */
  async treasuryAccounts(tx: Tx, spId: string): Promise<string[]> {
    const [row] = await tx.select({ a: schema.spSettings.treasuryAccount }).from(schema.spSettings).where(eq(schema.spSettings.spId, spId));
    return row?.a ? [row.a] : [];
  }

  /* candidates */
  async activeCustomers(tx: Tx, spId: string): Promise<{ id: string; name: string }[]> {
    return tx.select({ id: schema.customer.id, name: schema.customer.name }).from(schema.customer)
      .where(and(eq(schema.customer.spId, spId), sql`${schema.customer.archivedAt} IS NULL`));
  }
  async customerExists(tx: Tx, spId: string, id: string): Promise<boolean> {
    const [row] = await tx.select({ id: schema.customer.id }).from(schema.customer).where(and(eq(schema.customer.spId, spId), eq(schema.customer.id, id)));
    return !!row;
  }
  async ownAccountNumbers(tx: Tx, spId: string): Promise<string[]> {
    const rows = await tx.select({ n: schema.bankAccount.accountNumber, iban: schema.bankAccount.iban }).from(schema.bankAccount).where(eq(schema.bankAccount.spId, spId));
    return rows.flatMap((x) => [x.n, x.iban].filter((v): v is string => !!v));
  }
  async ownBankNames(tx: Tx, spId: string): Promise<string[]> {
    const rows = await tx.select({ n: schema.bankAccount.bankName }).from(schema.bankAccount).where(eq(schema.bankAccount.spId, spId));
    const fromStatements = await tx.selectDistinct({ n: schema.statement.bankName }).from(schema.statement).where(eq(schema.statement.spId, spId));
    return [...rows, ...fromStatements].flatMap((x) => (x.n ? [x.n] : []));
  }
  /** A credit note with money still to go back: what is due, in its currency (business 17.2.5a). */
  async refundDue(tx: Tx, spId: string, creditNoteId: string): Promise<{ due: string; currency: string; customerId: string } | undefined> {
    const r = await tx.execute(sql`
      SELECT c.customer_id, c.currency,
        greatest(least(c.total - c.paid_amount,
          greatest(o.paid_amount - (o.total - o.credited_amount), 0)
            - coalesce((SELECT sum(x.paid_amount) FROM invoice x WHERE x.credit_of_invoice_id = o.id AND x.id <> c.id), 0) - c.paid_amount), 0)::numeric(14,2) AS due
      FROM invoice c JOIN invoice o ON o.id = c.credit_of_invoice_id
      WHERE c.id = ${creditNoteId} AND c.sp_id = ${spId} AND c.type = 'CREDIT_NOTE' AND c.status <> 'DRAFT' FOR UPDATE OF c`);
    const row = r.rows[0] as { customer_id: string; currency: string; due: string } | undefined;
    return row && Number(row.due) > 0 ? { due: String(row.due), currency: row.currency.trim(), customerId: row.customer_id } : undefined;
  }

  /** Open invoices of an SP (business 12.2.1): INVOICE, ISSUED/SENT/PARTIALLY_PAID, not draft, with their open balance. */
  async openInvoices(tx: Tx, spId: string): Promise<MatchInvoice[]> {
    const i = schema.invoice;
    const rows = await tx.select({
      id: i.id, number: i.number, customerId: i.customerId, customerName: schema.customer.name, total: i.total, paid: i.paidAmount, off: i.writtenOffAmount, credited: i.creditedAmount,
      currency: i.currency, issueDate: i.issueDate,
    }).from(i).innerJoin(schema.customer, eq(schema.customer.id, i.customerId))
      .where(and(eq(i.spId, spId), eq(i.type, 'INVOICE'), inArray(i.status, ['ISSUED', 'SENT', 'PARTIALLY_PAID']), sql`${i.number} IS NOT NULL`))
      .orderBy(asc(i.issueDate), asc(i.number));
    return rows.map((x) => ({
      id: x.id, number: x.number!, customerId: x.customerId, customerName: x.customerName,
      openAmount: subMoney(subMoney(subMoney(x.total, x.credited), x.paid), x.off),
      currency: x.currency.trim(), issueDate: x.issueDate,
    }));
  }

  /* rules */
  async rules(tx: Tx, spId: string): Promise<MatchRuleInput[]> {
    const rows = await tx.select({ rule: r, customerLive: sql<boolean>`(${schema.customer.id} IS NOT NULL AND ${schema.customer.archivedAt} IS NULL)`,
      categoryLive: sql<boolean>`(${schema.expenseCategory.id} IS NOT NULL AND NOT ${schema.expenseCategory.archived})` }).from(r)
      .leftJoin(schema.customer, eq(schema.customer.id, r.customerId)).leftJoin(schema.expenseCategory, eq(schema.expenseCategory.id, r.categoryId)).where(eq(r.spId, spId));
    return rows.map(({ rule: x, customerLive, categoryLive }) => {
      const categoryGone = x.outcomeClass === 'EXPENSE' && x.categoryId !== null && !categoryLive;
      const band = amountBand(x.amountMin, x.amountMax, x.hits + x.confirmations);
      return {
        id: x.id, direction: x.direction as 'IN' | 'OUT', keyType: x.keyType as 'ACCOUNT' | 'NAME_KEY', key: x.key,
        outcomeClass: x.outcomeClass as MatchRuleInput['outcomeClass'], customerId: x.customerId, status: x.status as MatchRuleInput['status'],
        shared: x.shared, band: band ?? null, categoryId: categoryGone ? null : x.categoryId ?? x.systemCategory,
        targetMissing: (x.customerId !== null && !customerLive) || categoryGone,
      };
    });
  }
  async findRule(tx: Tx, spId: string, id: string) {
    const [row] = await tx.select().from(r).where(and(eq(r.id, id), eq(r.spId, spId)));
    return row;
  }
  listRules(tx: Tx, spId: string, input: ListInput): Promise<ListOutput<RuleRow>> {
    return queryList(tx, RULE_LIST, input, { select: RULE_SELECT, from: RULE_FROM, where: sql`match_rule.sp_id = ${spId}`, mapRow: toRuleRow });
  }
  async ruleRow(tx: Tx, spId: string, id: string): Promise<RuleRow | undefined> {
    const res = await tx.execute(sql`SELECT ${RULE_SELECT} ${RULE_FROM} WHERE match_rule.id = ${id} AND match_rule.sp_id = ${spId}`);
    const raw = res.rows[0] as Record<string, unknown> | undefined;
    return raw ? toRuleRow(raw) : undefined;
  }
  async updateRule(tx: Tx, id: string, expectedVersion: number, actorId: string | null, values: Partial<typeof r.$inferInsert>): Promise<boolean> {
    const rows = await tx.update(r).set({ ...values, version: sql`${r.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(r.id, id), eq(r.version, expectedVersion))).returning({ id: r.id });
    return rows.length === 1;
  }
  async deleteRule(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.update(ln).set({ appliedRuleId: null }).where(and(eq(ln.spId, spId), eq(ln.appliedRuleId, id)));
    await tx.delete(r).where(and(eq(r.id, id), eq(r.spId, spId)));
  }
  /**
   * Learn: one rule per key. A payer that is already known as another customer becomes `shared` and stops being
   * evidence (business 12.4.3). The observed amount range feeds the contradiction check (12.4.5).
   */
  async upsertRule(tx: Tx, scope: RuleScope, w: RuleWrite): Promise<string> {
    const [hit] = await tx.select().from(r).where(and(eq(r.spId, scope.spId), eq(r.direction, w.direction), eq(r.keyType, w.keyType), eq(r.key, w.key)));
    if (hit) {
      const sharedNow = hit.shared || (w.outcomeClass === 'CUSTOMER_PAYMENT' && hit.outcomeClass === 'CUSTOMER_PAYMENT' && hit.customerId !== null && w.customerId !== null && hit.customerId !== w.customerId);
      // A member's decision outranks a rule an SP user taught; an SP user never downgrades a trusted rule of a member.
      const status = scope.actorType === 'sp_user' && hit.status === 'TRUSTED' && hit.createdByActorType === 'member' ? hit.status : w.status;
      const category = w.category ?? (w.outcomeClass === 'EXPENSE' && hit.outcomeClass === 'EXPENSE' ? undefined : { categoryId: null, systemCategory: null });
      await tx.update(r).set({
        outcomeClass: w.outcomeClass, customerId: w.customerId, ...(category ?? {}), status: sharedNow ? 'SUGGEST' : status, shared: sharedNow,
        confirmations: sql`${r.confirmations} + 1`,
        amountMin: sql`LEAST(coalesce(${r.amountMin}, ${w.amount}::numeric), ${w.amount}::numeric)`,
        amountMax: sql`GREATEST(coalesce(${r.amountMax}, ${w.amount}::numeric), ${w.amount}::numeric)`,
        ...(scope.actorType === 'member' && hit.createdByActorType === 'sp_user' ? { confirmedBy: scope.actorId, confirmedAt: new Date() } : {}),
        version: sql`${r.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId,
      }).where(eq(r.id, hit.id));
      return hit.id;
    }
    const [row] = await tx.insert(r).values({
      firmId: scope.firmId, spId: scope.spId, direction: w.direction, keyType: w.keyType, key: w.key, outcomeClass: w.outcomeClass,
      customerId: w.customerId, ...(w.category ?? {}), status: w.status, createdFromLineId: scope.lineId, createdByActorType: scope.actorType,
      amountMin: w.amount, amountMax: w.amount, createdBy: scope.actorId, updatedBy: scope.actorId,
    }).returning({ id: r.id });
    return row!.id;
  }
  async recordRuleHit(tx: Tx, id: string, amount: string): Promise<void> {
    await tx.update(r).set({
      hits: sql`${r.hits} + 1`, lastHitAt: new Date(),
      amountMin: sql`LEAST(coalesce(${r.amountMin}, ${amount}::numeric), ${amount}::numeric)`,
      amountMax: sql`GREATEST(coalesce(${r.amountMax}, ${amount}::numeric), ${amount}::numeric)`,
    }).where(eq(r.id, id));
  }
  /** Undoing a human decision also withdraws the trust of the rule it taught, or the engine would re-apply the line at once. */
  async reverseRulesFromLine(tx: Tx, lineId: string): Promise<void> {
    await tx.update(r).set({ reversals: sql`${r.reversals} + 1`, status: 'SUGGEST', version: sql`${r.version} + 1`, updatedAt: new Date() }).where(eq(r.createdFromLineId, lineId));
  }
  /** Undoing an automatic decision lowers the rule's trust: it only suggests until a human confirms it again (12.4.3). */
  async reverseRule(tx: Tx, id: string): Promise<void> {
    await tx.update(r).set({ reversals: sql`${r.reversals} + 1`, status: 'SUGGEST', version: sql`${r.version} + 1`, updatedAt: new Date() }).where(eq(r.id, id));
  }
  async countAiCall(tx: Tx, scope: { firmId: string; spId: string }, v: { model: string; lineCount: number; tokensIn: number; tokensOut: number; costMicros: number; outcome: string }): Promise<void> {
    await tx.insert(schema.matchAiCall).values({ firmId: scope.firmId, spId: scope.spId, ...v });
  }

  /** Calls and spend of one firm over the last 24 hours, for the per-firm AI limits. */
  async aiUsageLastDay(tx: Tx, firmId: string): Promise<{ calls: number; costMicros: number }> {
    const res = await tx.execute(sql`SELECT count(*)::int AS calls, coalesce(sum(cost_micros), 0)::bigint AS cost FROM match_ai_call WHERE firm_id = ${firmId} AND created_at > now() - interval '24 hours'`);
    const r = res.rows[0] as { calls: number; cost: string | number };
    return { calls: Number(r.calls), costMicros: Number(r.cost) };
  }

  /* review */
  async reviewSummary(tx: Tx, spId: string, onlyAsked: boolean): Promise<{ total: number; acceptable: number; asked: number; byType: Record<string, number> }> {
    const res = await tx.execute(sql`
      SELECT coalesce(review_type, 'IN_UNKNOWN') AS review_type, count(*)::int AS n,
        count(*) FILTER (WHERE confidence_band = 'HIGH' AND resolution = 'REVIEW')::int AS high, count(*) FILTER (WHERE ask_sp)::int AS asked
      FROM statement_line l JOIN statement s ON s.id = l.statement_id
      WHERE l.sp_id = ${spId} AND s.status <> 'DELETED' AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION') ${onlyAsked ? sql`AND l.ask_sp` : sql``}
      GROUP BY 1`);
    const rows = res.rows as { review_type: string; n: number; high: number; asked: number }[];
    return {
      total: rows.reduce((a, x) => a + x.n, 0), acceptable: rows.reduce((a, x) => a + x.high, 0), asked: rows.reduce((a, x) => a + x.asked, 0),
      byType: Object.fromEntries(rows.map((x) => [x.review_type, x.n])),
    };
  }
}
