import { Injectable } from '@nestjs/common';
import { queryList, sql, type FieldDef, type ListSpec, type SQL, type Tx } from '@sp/db';
import type { FeeAgeBucket, FeeCollectionRow, FeeLedgerItem, FeeStanding, FeeState, ListInput, ListOutput } from '@sp/contracts';
import { addMonths, monthEnd, monthStart } from './months';

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });
const money = (col: string): FieldDef => f({ type: 'money', pgType: 'numeric', expr: sql.raw(`o.${col}`), currency: sql`'BAM'::text`, sortable: true });
const en = (col: string, sortable = true): FieldDef => f({ type: 'enum', pgType: 'text', expr: sql.raw(`o.${col}`), sortExpr: sql.raw(`o.${col}`), sortable });
const day = (col: string): FieldDef => f({ type: 'date', pgType: 'date', expr: sql.raw(`o.${col}`), sortable: true });

export const FEE_COLLECTION_LIST: ListSpec = {
  idExpr: sql`o.id`,
  searchExpr: sql`f_unaccent(lower(o.sp_name || ' ' || coalesce(o.sp_jib, '')))`,
  defaultSort: [{ field: 'owed', direction: 'desc' }],
  fields: {
    sp_name: f({ type: 'text', pgType: 'text', expr: sql`o.sp_name`, sortExpr: sql`lower(o.sp_name) COLLATE sp_text`, sortable: true }),
    sp_id: en('id::text', false), sp_status: en('sp_status'), assignee_id: en('assignee_id::text', false),
    fee_amount: money('fee_amount'), charged: money('charged'), paid: money('paid'), arrears: money('arrears'), owed: money('owed'),
    state: en('state'), standing: en('standing'), age_bucket: en('age_bucket', false),
    oldest_days: f({ type: 'number', pgType: 'integer', expr: sql`o.oldest_days`, sortable: true }),
    last_paid_on: day('last_paid_on'), statements_through: day('statements_through'), due_date: day('due_date'),
  },
};

export type CollectionParams = {
  /** Collection month `YYYY-MM`: the charges due in it (business 29.2). */
  month: string;
  today: string;
  /** ACCOUNTANT: only assigned SPs. */
  assignedTo?: string | undefined;
};

/** Who is in scope: the assigned SPs of an accountant, else the whole firm (RLS does the rest). */
const scopeOf = (p: CollectionParams, col: SQL): SQL => (p.assignedTo ? sql`AND ${col} IN (SELECT sp_id FROM sp_assignment WHERE user_id = ${p.assignedTo})` : sql``);

/**
 * The fee of a service month as the monthly job charges it (`ObligationsRepository.feeFor`): the schedule row valid for
 * the month, else, when the SP has no schedule at all, the monthly fee of onboarding.
 */
const feeOf = (month: string): SQL => sql`(CASE WHEN EXISTS (SELECT 1 FROM fee_schedule fs WHERE fs.sp_id = sp.id)
    THEN (SELECT fs.amount FROM fee_schedule fs WHERE fs.sp_id = sp.id AND fs.valid_from_month <= ${month} AND (fs.valid_to_month IS NULL OR fs.valid_to_month >= ${month}) ORDER BY fs.valid_from_month DESC LIMIT 1)
    ELSE sp.monthly_fee END)`;

/** Open amount of a fee charge; waived and paid charges owe nothing (R-29.3). */
const OPEN = sql`(CASE WHEN c.status IN ('OPEN','PAID_PARTLY') THEN c.amount - c.paid_amount ELSE 0 END)`;

/**
 * One row per entrepreneur for collection month C (business 29.4.2): every ACTIVE or PAUSED one, and any other with a
 * charge due in C or still owing. Every figure is read from the SERVICE_FEE obligations and their payments (R-29.1).
 */
export function collectionFrom(p: CollectionParams): SQL {
  const from = monthStart(p.month);
  const to = monthEnd(p.month);
  const service = addMonths(p.month, -1);
  return sql`FROM (
    SELECT d.*,
      (d.remaining + d.arrears)::numeric(14,2) AS owed,
      CASE WHEN d.cur_n = 0 THEN CASE WHEN d.sp_status IN ('ACTIVE','PAUSED') AND coalesce(d.fee_amount, 0) = 0 THEN 'NO_FEE' ELSE 'NO_CHARGE' END
           WHEN d.cur_waived THEN 'WAIVED'
           WHEN d.remaining = 0 THEN 'PAID'
           WHEN d.paid > 0 THEN 'PAID_PARTLY'
           WHEN d.due_date >= ${p.today}::date THEN 'NOT_DUE'
           WHEN d.statements_through IS NULL OR d.statements_through < d.due_date THEN 'NOT_CONFIRMED'
           ELSE 'LATE' END AS state,
      CASE WHEN d.remaining + d.arrears > 0 THEN 'OWING'
           WHEN d.cur_n = 0 AND d.sp_status IN ('ACTIVE','PAUSED') AND coalesce(d.fee_amount, 0) = 0 THEN 'NO_FEE'
           WHEN d.cur_n > 0 THEN 'SETTLED' ELSE NULL END AS standing,
      CASE WHEN d.oldest_due IS NULL THEN NULL WHEN d.oldest_due >= ${p.today}::date THEN 'not_due'
           WHEN ${p.today}::date - d.oldest_due <= 30 THEN 'd1_30' WHEN ${p.today}::date - d.oldest_due <= 60 THEN 'd31_60'
           WHEN ${p.today}::date - d.oldest_due <= 90 THEN 'd61_90' ELSE 'd90_plus' END AS age_bucket,
      CASE WHEN d.oldest_due IS NULL THEN NULL ELSE greatest(${p.today}::date - d.oldest_due, 0) END AS oldest_days
    FROM (
      SELECT sp.id, sp.name AS sp_name, sp.jib AS sp_jib, sp.status AS sp_status,
        asg.user_id AS assignee_id, asg.name AS assignee_name,
        ${feeOf(service)} AS fee_amount,
        cur.n AS cur_n, cur.id AS obligation_id, cur.version, cur.charged, cur.paid, cur.remaining, cur.due_date, cur.waived AS cur_waived,
        arr.arrears, arr.months AS arrears_months, old.period AS oldest_period, old.due_date AS oldest_due,
        lp.paid_on AS last_paid_on, lp.amount AS last_paid_amount, lp.source AS last_paid_source,
        st.through AS statements_through
      FROM sp
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS n, (array_agg(c.id ORDER BY c.period DESC))[1] AS id, (array_agg(c.version ORDER BY c.period DESC))[1] AS version,
          coalesce(sum(c.amount) FILTER (WHERE c.status <> 'WAIVED'), 0)::numeric(14,2) AS charged,
          coalesce(sum(c.paid_amount), 0)::numeric(14,2) AS paid,
          coalesce(sum(${OPEN}), 0)::numeric(14,2) AS remaining,
          min(c.due_date) AS due_date, coalesce(bool_and(c.status = 'WAIVED'), FALSE) AS waived
        FROM obligation c WHERE c.sp_id = sp.id AND c.kind = 'SERVICE_FEE' AND c.due_date BETWEEN ${from}::date AND ${to}::date
      ) cur ON TRUE
      LEFT JOIN LATERAL (
        SELECT coalesce(sum(${OPEN}), 0)::numeric(14,2) AS arrears, count(*) FILTER (WHERE ${OPEN} > 0)::int AS months
        FROM obligation c WHERE c.sp_id = sp.id AND c.kind = 'SERVICE_FEE' AND c.due_date < ${from}::date
      ) arr ON TRUE
      LEFT JOIN LATERAL (
        SELECT c.period, c.due_date FROM obligation c
        WHERE c.sp_id = sp.id AND c.kind = 'SERVICE_FEE' AND c.due_date <= ${to}::date AND ${OPEN} > 0 ORDER BY c.due_date, c.period LIMIT 1
      ) old ON TRUE
      LEFT JOIN LATERAL (
        SELECT pm.paid_on, pm.amount, pm.source FROM obligation_payment pm JOIN obligation c ON c.id = pm.obligation_id
        WHERE pm.sp_id = sp.id AND c.kind = 'SERVICE_FEE' ORDER BY pm.paid_on DESC, pm.created_at DESC LIMIT 1
      ) lp ON TRUE
      LEFT JOIN LATERAL (SELECT max(period_to) AS through FROM statement WHERE sp_id = sp.id AND status IN ('PARSED','BOOKED')) st ON TRUE
      LEFT JOIN LATERAL (
        SELECT a.user_id, u.name FROM sp_assignment a JOIN "user" u ON u.id = a.user_id WHERE a.sp_id = sp.id ORDER BY u.name LIMIT 1
      ) asg ON TRUE
      WHERE (sp.status IN ('ACTIVE','PAUSED') OR cur.n > 0 OR arr.arrears > 0) ${scopeOf(p, sql`sp.id`)}
    ) d
  ) o`;
}

const SELECT = sql`o.id, o.sp_name, o.sp_jib, o.sp_status, o.assignee_name, o.fee_amount, o.obligation_id, o.version, o.charged, o.paid, o.state, o.standing,
  o.due_date::text AS due_date, o.arrears, o.arrears_months, o.owed, o.oldest_period, o.oldest_days, o.age_bucket,
  o.last_paid_on::text AS last_paid_on, o.last_paid_amount, o.last_paid_source, o.statements_through::text AS statements_through`;

const money2 = (v: unknown): string => (v === null || v === undefined ? '0.00' : String(v));
function toRow(r: Raw): FeeCollectionRow {
  return {
    id: String(r['id']), sp_name: String(r['sp_name']), sp_jib: str(r['sp_jib']), sp_status: String(r['sp_status']), assignee_name: str(r['assignee_name']),
    fee_amount: str(r['fee_amount']), obligation_id: str(r['obligation_id']), version: r['version'] === null || r['version'] === undefined ? null : Number(r['version']),
    charged: money2(r['charged']), paid: money2(r['paid']), state: r['state'] as FeeState, standing: (r['standing'] ?? null) as FeeStanding | null,
    due_date: str(r['due_date']), arrears: money2(r['arrears']), arrears_months: Number(r['arrears_months'] ?? 0), owed: money2(r['owed']),
    oldest_period: str(r['oldest_period']), oldest_days: r['oldest_days'] === null || r['oldest_days'] === undefined ? null : Number(r['oldest_days']),
    age_bucket: (r['age_bucket'] ?? null) as FeeAgeBucket | null,
    last_paid_on: str(r['last_paid_on']), last_paid_amount: str(r['last_paid_amount']), last_paid_source: str(r['last_paid_source']) as FeeCollectionRow['last_paid_source'],
    statements_through: str(r['statements_through']),
  };
}

export type CollectionTotals = {
  expected: string; expected_sps: number; collected: string; remaining: string; arrears: string; arrears_sps: number; owed: string; owed_sps: number;
  not_confirmed_sps: number; no_fee_sps: number; due_date: string | null; aging: Record<FeeAgeBucket, string>;
};

/** Read model of Naplata (tech 16.3). No table of its own: the SERVICE_FEE obligations and their payments. */
@Injectable()
export class FeesCollectionRepository {
  list(tx: Tx, p: CollectionParams, input: ListInput): Promise<ListOutput<FeeCollectionRow>> {
    return queryList(tx, FEE_COLLECTION_LIST, input, { select: SELECT, from: collectionFrom(p), mapRow: toRow });
  }

  /** The figures of the strip, from the same rows as the table, so they always add up (AC-29.10). */
  async totals(tx: Tx, p: CollectionParams): Promise<CollectionTotals> {
    const r = await tx.execute(sql`SELECT
        coalesce(sum(o.charged), 0)::numeric(14,2) AS expected, count(*) FILTER (WHERE o.charged > 0)::int AS expected_sps,
        coalesce(sum(o.charged - o.remaining_c), 0)::numeric(14,2) AS collected, coalesce(sum(o.remaining_c), 0)::numeric(14,2) AS remaining,
        coalesce(sum(o.arrears), 0)::numeric(14,2) AS arrears, count(*) FILTER (WHERE o.arrears > 0)::int AS arrears_sps,
        coalesce(sum(o.owed), 0)::numeric(14,2) AS owed, count(*) FILTER (WHERE o.owed > 0)::int AS owed_sps,
        count(*) FILTER (WHERE o.state = 'NOT_CONFIRMED')::int AS not_confirmed_sps, count(*) FILTER (WHERE o.state = 'NO_FEE')::int AS no_fee_sps,
        min(o.due_date)::text AS due_date
      FROM (SELECT o.*, (o.owed - o.arrears) AS remaining_c ${collectionFrom(p)}) o`);
    const t = r.rows[0] as Raw;
    // Age of every open charge due up to the end of C, whatever entrepreneur (R-29.6): the buckets add up to `owed`.
    const a = await tx.execute(sql`SELECT
        CASE WHEN c.due_date >= ${p.today}::date THEN 'not_due' WHEN ${p.today}::date - c.due_date <= 30 THEN 'd1_30'
             WHEN ${p.today}::date - c.due_date <= 60 THEN 'd31_60' WHEN ${p.today}::date - c.due_date <= 90 THEN 'd61_90' ELSE 'd90_plus' END AS bucket,
        sum(${OPEN})::numeric(14,2) AS amount
      FROM obligation c WHERE c.kind = 'SERVICE_FEE' AND c.due_date <= ${monthEnd(p.month)}::date AND ${OPEN} > 0 ${scopeOf(p, sql`c.sp_id`)}
      GROUP BY 1`);
    const aging: Record<FeeAgeBucket, string> = { not_due: '0.00', d1_30: '0.00', d31_60: '0.00', d61_90: '0.00', d90_plus: '0.00' };
    for (const x of a.rows as Raw[]) aging[x['bucket'] as FeeAgeBucket] = String(x['amount']);
    return {
      expected: String(t['expected']), expected_sps: Number(t['expected_sps']), collected: String(t['collected']), remaining: String(t['remaining']),
      arrears: String(t['arrears']), arrears_sps: Number(t['arrears_sps']), owed: String(t['owed']), owed_sps: Number(t['owed_sps']),
      not_confirmed_sps: Number(t['not_confirmed_sps']), no_fee_sps: Number(t['no_fee_sps']), due_date: str(t['due_date']), aging,
    };
  }

  /** Whether any charge falls due in C; none means the month is projected (R-29.7). */
  async hasCharges(tx: Tx, p: CollectionParams): Promise<boolean> {
    const r = await tx.execute(sql`SELECT 1 FROM obligation c WHERE c.kind = 'SERVICE_FEE' AND c.due_date BETWEEN ${monthStart(p.month)}::date AND ${monthEnd(p.month)}::date ${scopeOf(p, sql`c.sp_id`)} LIMIT 1`);
    return r.rows.length > 0;
  }

  /** What the job will charge for the service month C−1: the fee of every ACTIVE and PAUSED entrepreneur (R-29.7). */
  async projection(tx: Tx, p: CollectionParams): Promise<{ expected: string; sps: number }> {
    const r = await tx.execute(sql`SELECT coalesce(sum(x.fee), 0)::numeric(14,2) AS expected, count(*) FILTER (WHERE x.fee > 0)::int AS sps
      FROM (SELECT ${feeOf(addMonths(p.month, -1))} AS fee FROM sp WHERE sp.status IN ('ACTIVE','PAUSED') ${scopeOf(p, sql`sp.id`)}) x`);
    const t = r.rows[0] as Raw;
    return { expected: String(t['expected']), sps: Number(t['sps']) };
  }

  /** Fee payments dated inside C, on any charge (the cash view, business 29.2). */
  async cashIn(tx: Tx, p: CollectionParams): Promise<{ amount: string; count: number }> {
    const r = await tx.execute(sql`SELECT coalesce(sum(pm.amount), 0)::numeric(14,2) AS amount, count(*)::int AS n
      FROM obligation_payment pm JOIN obligation c ON c.id = pm.obligation_id
      WHERE c.kind = 'SERVICE_FEE' AND pm.paid_on BETWEEN ${monthStart(p.month)}::date AND ${monthEnd(p.month)}::date ${scopeOf(p, sql`pm.sp_id`)}`);
    const t = r.rows[0] as Raw;
    return { amount: String(t['amount']), count: Number(t['n']) };
  }

  /** Expected and collected per collection month, `from` to `to` inclusive. */
  async trend(tx: Tx, p: CollectionParams, fromMonth: string): Promise<Map<string, { expected: string; collected: string }>> {
    const r = await tx.execute(sql`SELECT to_char(c.due_date, 'YYYY-MM') AS month,
        coalesce(sum(c.amount) FILTER (WHERE c.status <> 'WAIVED'), 0)::numeric(14,2) AS expected,
        coalesce(sum(c.paid_amount), 0)::numeric(14,2) AS collected
      FROM obligation c WHERE c.kind = 'SERVICE_FEE' AND c.due_date BETWEEN ${monthStart(fromMonth)}::date AND ${monthEnd(p.month)}::date ${scopeOf(p, sql`c.sp_id`)}
      GROUP BY 1`);
    return new Map((r.rows as Raw[]).map((x) => [String(x['month']), { expected: String(x['expected']), collected: String(x['collected']) }]));
  }

  async feeDueDay(tx: Tx): Promise<number> {
    const r = await tx.execute(sql`SELECT fee_due_day FROM firm_settings LIMIT 1`);
    return Number((r.rows[0] as { fee_due_day?: number } | undefined)?.fee_due_day ?? 15);
  }

  async accountantsSeeCollection(tx: Tx): Promise<boolean> {
    const r = await tx.execute(sql`SELECT fees_accountants_see_collection AS v FROM firm_settings LIMIT 1`);
    return Boolean((r.rows[0] as { v?: boolean } | undefined)?.v);
  }

  /* ---- ledger of one entrepreneur (business 29.8) ---- */

  async spHeader(tx: Tx, spId: string, currentMonth: string): Promise<{ name: string; fee: string | null; status: string } | undefined> {
    const r = await tx.execute(sql`SELECT sp.name, sp.status, ${feeOf(currentMonth)} AS fee FROM sp WHERE sp.id = ${spId}`);
    const x = r.rows[0] as Raw | undefined;
    return x ? { name: String(x['name']), fee: str(x['fee']), status: String(x['status']) } : undefined;
  }

  /** Month from which today's fee applies (the schedule row valid now), or null when the fee comes from onboarding. */
  async feeFrom(tx: Tx, spId: string, currentMonth: string): Promise<string | null> {
    const r = await tx.execute(sql`SELECT valid_from_month FROM fee_schedule WHERE sp_id = ${spId} AND valid_from_month <= ${currentMonth}
      AND (valid_to_month IS NULL OR valid_to_month >= ${currentMonth}) ORDER BY valid_from_month DESC LIMIT 1`);
    return str((r.rows[0] as Raw | undefined)?.['valid_from_month']);
  }

  /** Every fee charge of the SP, oldest first, with its payments. */
  async charges(tx: Tx, spId: string): Promise<(Omit<FeeLedgerItem, 'state' | 'balance'> & { status: string; statements_through: string | null })[]> {
    const r = await tx.execute(sql`SELECT c.id, c.version, c.period, c.due_date::text AS due_date, c.amount, c.paid_amount, c.status, c.waived_reason,
        (SELECT max(period_to)::text FROM statement WHERE sp_id = c.sp_id AND status IN ('PARSED','BOOKED')) AS statements_through,
        coalesce((SELECT json_agg(json_build_object('id', pm.id, 'amount', pm.amount::text, 'paid_on', pm.paid_on::text, 'source', pm.source,
          'statement_line_id', pm.statement_line_id, 'note', pm.note) ORDER BY pm.paid_on, pm.created_at) FROM obligation_payment pm WHERE pm.obligation_id = c.id), '[]'::json) AS payments
      FROM obligation c WHERE c.sp_id = ${spId} AND c.kind = 'SERVICE_FEE' ORDER BY c.period`);
    return (r.rows as Raw[]).map((x) => ({
      obligation_id: String(x['id']), version: Number(x['version']), period: String(x['period']), due_date: String(x['due_date']),
      amount: String(x['amount']), paid_amount: String(x['paid_amount']), status: String(x['status']), waived_reason: str(x['waived_reason']),
      statements_through: str(x['statements_through']), payments: x['payments'] as FeeLedgerItem['payments'],
    }));
  }

  /** Open charges of the SP, oldest first, locked for the allocation (tech 16.4). */
  async openCharges(tx: Tx, spId: string): Promise<{ id: string; period: string; open: string; version: number }[]> {
    const r = await tx.execute(sql`SELECT c.id, c.period, (c.amount - c.paid_amount)::numeric(14,2)::text AS open, c.version FROM obligation c
      WHERE c.sp_id = ${spId} AND c.kind = 'SERVICE_FEE' AND c.status IN ('OPEN','PAID_PARTLY') ORDER BY c.period, c.due_date FOR UPDATE`);
    return (r.rows as Raw[]).map((x) => ({ id: String(x['id']), period: String(x['period']), open: String(x['open']), version: Number(x['version']) }));
  }

  /** The charge of each given SP due in C that is still open (bulk "Označi kao plaćeno"). */
  async openChargesDueIn(tx: Tx, p: CollectionParams, spIds: string[]): Promise<{ id: string; sp_id: string; version: number }[]> {
    const r = await tx.execute(sql`SELECT c.id, c.sp_id, c.version FROM obligation c
      WHERE c.kind = 'SERVICE_FEE' AND c.status IN ('OPEN','PAID_PARTLY') AND c.due_date BETWEEN ${monthStart(p.month)}::date AND ${monthEnd(p.month)}::date
        AND c.sp_id IN (${sql.join(spIds.map((id) => sql`${id}::uuid`), sql`, `)}) ${scopeOf(p, sql`c.sp_id`)}`);
    return (r.rows as Raw[]).map((x) => ({ id: String(x['id']), sp_id: String(x['sp_id']), version: Number(x['version']) }));
  }
}
