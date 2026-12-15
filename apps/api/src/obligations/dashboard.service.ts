import { Inject, Injectable } from '@nestjs/common';
import { AppError, SMALL_LIMIT, missingSpFields, type AttentionKind, type Dashboard, type ObligationRow } from '@sp/contracts';
import { sql, type Tx } from '@sp/db';
import type { ScopedContext } from '../platform/operations';
import { addDays, addMonths, currentMonth, daysBetween, monthEnd, monthStart, previousMonth, todayIso } from './months';
import { ObligationsRepository } from './obligations.repository';

type Raw = Record<string, unknown>;
const n2 = (v: unknown): string => (Math.round(Number(v ?? 0) * 100) / 100).toFixed(2);
const UNPAID = sql`i.type = 'INVOICE' AND i.status IN ('ISSUED','SENT','PARTIALLY_PAID')`;
/** Remaining receivable in BAM; foreign invoices at their issue-date value, proportionally (business 7.2). */
const REMAINING = sql`CASE WHEN i.currency = 'BAM' THEN greatest(i.total - i.credited_amount - i.paid_amount, 0) WHEN i.total > 0 THEN round(coalesce(i.total_bam, 0) * greatest(i.total - i.credited_amount - i.paid_amount, 0) / i.total, 2) ELSE 0 END`;

/**
 * The SP dashboard (business 7): read-only, and every figure uses the sources of the dedicated screens (income book,
 * expenses, invoices, obligations, statements, review). One round of queries per request.
 */
@Injectable()
export class DashboardService {
  constructor(@Inject(ObligationsRepository) private readonly obligations: ObligationsRepository) {}

  async get(ctx: ScopedContext, spId: string, requestedMonth?: string): Promise<Dashboard> {
    const tx = ctx.tx;
    const today = todayIso();
    const thisMonth = currentMonth();
    // A month picker never offers the future (business 7.1).
    const month = requestedMonth && requestedMonth <= thisMonth ? requestedMonth : thisMonth;
    const year = Number(today.slice(0, 4));
    const yearStart = `${year}-01-01`;

    const spRow = (await tx.execute(sql`SELECT name, owner_name, activity_code, activity_type, registration_date::text AS registration_date, municipality, address, city,
      small_entrepreneur, tax_regime, pdv_status, jib, (jmbg IS NOT NULL) AS has_jmbg, contact_email FROM sp WHERE id = ${spId}`)).rows[0] as Raw | undefined;
    if (!spRow) throw new AppError('NOT_FOUND');

    const sum = async (table: 'income' | 'expenses', from: string, to: string): Promise<string> => {
      const q = table === 'income'
        ? sql`SELECT coalesce(sum(total), 0) AS v FROM income_entry WHERE sp_id = ${spId} AND status = 'ACTIVE' AND posted_at BETWEEN ${from}::date AND ${to}::date`
        : sql`SELECT coalesce(sum(amount_bam), 0) AS v FROM expense WHERE sp_id = ${spId} AND status = 'ACTIVE' AND date BETWEEN ${from}::date AND ${to}::date`;
      return n2(((await tx.execute(q)).rows[0] as { v: string }).v);
    };
    const [income, expenses, ytd, ytdExpenses] = await Promise.all([
      sum('income', monthStart(month), monthEnd(month)), sum('expenses', monthStart(month), monthEnd(month)),
      sum('income', yearStart, today), sum('expenses', yearStart, today),
    ]);

    /* ---- limit ---- */
    const day = daysBetween(yearStart, today) + 1;
    const projected = day >= 31 ? n2((Number(ytd) / day) * (year % 4 === 0 ? 366 : 365)) : null;
    const percent = Math.round((Number(ytd) / Number(SMALL_LIMIT)) * 1000) / 10;
    const limit: Dashboard['limit'] = {
      ytd, limit: SMALL_LIMIT, percent, remaining: n2(Math.max(0, Number(SMALL_LIMIT) - Number(ytd))), projected,
      state: percent >= 100 ? 'OVER' : projected && Number(projected) > Number(SMALL_LIMIT) ? 'PROJECTED_OVER' : percent >= 80 ? 'NEAR' : 'SAFE',
    };

    /* ---- receivables ---- */
    const open = (await tx.execute(sql`
      SELECT i.id, i.number, c.name AS customer, i.currency, greatest(i.total - i.credited_amount - i.paid_amount, 0) AS remaining, ${REMAINING} AS remaining_bam, i.due_date::text AS due
      FROM invoice i JOIN customer c ON c.id = i.customer_id WHERE i.sp_id = ${spId} AND ${UNPAID} ORDER BY i.due_date, i.id`)).rows as Raw[];
    const late = (r: Raw) => Math.max(0, daysBetween(String(r['due']), today));
    const bucket = (pred: (d: number) => boolean) => n2(open.filter((r) => pred(late(r))).reduce((a, r) => a + Number(r['remaining_bam']), 0));
    const receivables: Dashboard['receivables'] = {
      total: n2(open.reduce((a, r) => a + Number(r['remaining_bam']), 0)), count: open.length,
      in_time: bucket((d) => d === 0), late_1_30: bucket((d) => d >= 1 && d <= 30), late_30_plus: bucket((d) => d > 30),
      oldest_days: open.reduce((m, r) => Math.max(m, late(r)), 0),
      top: open.slice(0, 5).map((r) => ({ id: String(r['id']), number: r['number'] === null ? null : String(r['number']), customer: String(r['customer']), amount: n2(r['remaining']), currency: String(r['currency']).trim(), days_late: late(r) })),
    };

    /* ---- needs attention (business 7.1, ordered by severity) ---- */
    const attention: Dashboard['attention'] = [];
    const add = (kind: AttentionKind, count: number, amount: string | null, params: Record<string, string | number> = {}) => {
      if (count > 0) attention.push({ kind, count, amount, params });
    };
    const obl = (await tx.execute(sql`SELECT kind, period, due_date::text AS due, (amount - paid_amount) AS rem FROM obligation
      WHERE sp_id = ${spId} AND status IN ('OPEN','PAID_PARTLY') ORDER BY due_date`)).rows as Raw[];
    const lateObl = obl.filter((o) => String(o['due']) < today);
    add('OBLIGATION_LATE', lateObl.length, n2(lateObl.reduce((a, o) => a + Number(o['rem']), 0)), { days: lateObl.length ? daysBetween(String(lateObl[0]!['due']), today) : 0 });
    const soon = obl.filter((o) => String(o['due']) >= today && String(o['due']) <= addDays(today, 15));
    add('OBLIGATION_DUE_SOON', soon.length, n2(soon.reduce((a, o) => a + Number(o['rem']), 0)), { due: soon.length ? String(soon[0]!['due']) : '' });
    const review = Number(((await tx.execute(sql`SELECT count(*)::int AS n FROM statement_line l JOIN statement s ON s.id = l.statement_id
      WHERE l.sp_id = ${spId} AND s.status <> 'DELETED' AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION')`)).rows[0] as { n: number }).n);
    add('REVIEW_OPEN', review, null);
    const through = ((await tx.execute(sql`SELECT max(period_to)::text AS t FROM statement WHERE sp_id = ${spId} AND status IN ('PARSED','BOOKED')`)).rows[0] as { t: string | null }).t;
    const lastClosed = previousMonth();
    add('STATEMENT_MISSING', !through || through < monthEnd(lastClosed) ? 1 : 0, null, { period: lastClosed, through: through ?? '' });
    const overdue = open.filter((r) => late(r) > 0);
    add('INVOICES_OVERDUE', overdue.length, n2(overdue.reduce((a, r) => a + Number(r['remaining_bam']), 0)), { oldest: overdue.reduce((m, r) => Math.max(m, late(r)), 0) });
    const unsent = (await tx.execute(sql`SELECT count(*)::int AS n FROM invoice i WHERE i.sp_id = ${spId} AND i.type = 'INVOICE' AND i.status = 'ISSUED' AND i.issue_date < ${addDays(today, -3)}::date`)).rows[0] as { n: number };
    add('INVOICES_NOT_SENT', Number(unsent.n), null);
    const unc = (await tx.execute(sql`SELECT count(*)::int AS n, coalesce(sum(amount_bam), 0) AS total FROM expense WHERE sp_id = ${spId} AND status = 'ACTIVE' AND category_id IS NULL AND system_category IS NULL AND date >= ${yearStart}::date`)).rows[0] as Raw;
    add('EXPENSES_UNCATEGORIZED', Number(unc['n']), n2(unc['total']));
    add('LIMIT_THRESHOLD', percent >= 80 ? 1 : 0, null, { percent: Math.floor(percent) });
    const missing = missingSpFields({
      name: String(spRow['name']), jib: spRow['jib'] as string | null, activity_code: spRow['activity_code'] as string | null, activity_type: spRow['activity_type'] as string | null,
      registration_date: spRow['registration_date'] as string | null, municipality: spRow['municipality'] as string | null, address: spRow['address'] as string | null,
      city: spRow['city'] as string | null, tax_regime: spRow['tax_regime'] as string | null, owner_name: String(spRow['owner_name']),
      has_jmbg: Boolean(spRow['has_jmbg']), contact_email: spRow['contact_email'] as string | null,
    });
    add('SP_DATA_MISSING', missing.length, null, { count: missing.length });
    const noRate = (await tx.execute(sql`SELECT (SELECT count(*) FROM expense WHERE sp_id = ${spId} AND status = 'ACTIVE' AND amount_bam IS NULL)::int
      + (SELECT count(*) FROM invoice WHERE sp_id = ${spId} AND type = 'INVOICE' AND status NOT IN ('DRAFT','CANCELLED') AND currency <> 'BAM' AND total_bam IS NULL)::int AS n`)).rows[0] as { n: number };
    add('RATE_MISSING', Number(noRate.n), null);

    /* ---- charts ---- */
    const first = addMonths(thisMonth, -11);
    const series = (await tx.execute(sql`
      SELECT to_char(m, 'YYYY-MM') AS month,
        (SELECT coalesce(sum(total), 0) FROM income_entry WHERE sp_id = ${spId} AND status = 'ACTIVE' AND posted_at >= m AND posted_at < m + interval '1 month') AS income,
        (SELECT coalesce(sum(amount_bam), 0) FROM expense WHERE sp_id = ${spId} AND status = 'ACTIVE' AND date >= m AND date < m + interval '1 month') AS expenses,
        (SELECT coalesce(sum(total), 0) FROM income_entry WHERE sp_id = ${spId} AND status = 'ACTIVE' AND posted_at >= date_trunc('year', m) AND posted_at < m + interval '1 month') AS ytd
      FROM generate_series(${monthStart(first)}::date, ${monthStart(thisMonth)}::date, interval '1 month') AS m ORDER BY m`)).rows as Raw[];
    const customers = (await tx.execute(sql`
      SELECT e.customer_id, c.name, sum(e.total) AS total FROM income_entry e LEFT JOIN customer c ON c.id = e.customer_id
      WHERE e.sp_id = ${spId} AND e.status = 'ACTIVE' AND e.posted_at >= ${yearStart}::date GROUP BY 1, 2 ORDER BY 3 DESC, 2`)).rows as Raw[];
    const topCustomers = customers.slice(0, 5);
    const categories = (await tx.execute(sql`
      SELECT coalesce(c.id::text, e.system_category) AS category, c.name_ba, c.name_en, sum(e.amount_bam) AS total
      FROM expense e LEFT JOIN expense_category c ON c.id = e.category_id WHERE e.sp_id = ${spId} AND e.status = 'ACTIVE' AND e.date >= ${yearStart}::date AND e.amount_bam IS NOT NULL
      GROUP BY 1, 2, 3 ORDER BY 4 DESC, 1`)).rows as Raw[];

    /* ---- year in numbers ---- */
    const paidFor = async (kind: string) => n2(((await tx.execute(sql`SELECT coalesce(sum(paid_amount), 0) AS v FROM obligation WHERE sp_id = ${spId} AND kind = ${kind} AND paid_on >= ${yearStart}::date`)).rows[0] as { v: string }).v);
    const inv = (await tx.execute(sql`
      SELECT count(*) FILTER (WHERE issue_date >= ${yearStart}::date AND status NOT IN ('DRAFT','CANCELLED'))::int AS issued,
        count(*) FILTER (WHERE status = 'PAID' AND paid_at >= ${yearStart}::date)::int AS paid,
        count(*) FILTER (WHERE status = 'PAID' AND paid_at >= ${yearStart}::date AND paid_at <= due_date)::int AS on_time,
        avg(paid_at - issue_date) FILTER (WHERE status = 'PAID' AND paid_at >= ${yearStart}::date) AS avg_days
      FROM invoice WHERE sp_id = ${spId} AND type = 'INVOICE'`)).rows[0] as Raw;
    const monthsElapsed = Number(today.slice(5, 7));

    const lastClosedObligations: ObligationRow[] = await this.obligations.list(tx, spId, today, lastClosed);

    return {
      today, month,
      sp: { name: String(spRow['name']), owner_name: String(spRow['owner_name']), activity_code: spRow['activity_code'] as string | null, municipality: spRow['municipality'] as string | null, small_entrepreneur: spRow['tax_regime'] === 'SMALL_LUMP_SUM', tax_regime: spRow['tax_regime'] as 'SMALL_LUMP_SUM' | 'STANDARD', pdv_status: spRow['pdv_status'] as 'NOT_IN_PDV' | 'IN_PDV' },
      hero: { income, expenses, difference: n2(Number(income) - Number(expenses)) },
      limit, attention, receivables,
      monthly: series.map((r) => ({ month: String(r['month']), income: n2(r['income']), expenses: n2(r['expenses']), ytd: n2(r['ytd']) })),
      by_customer: topCustomers.map((r) => ({ customer_id: r['customer_id'] === null ? null : String(r['customer_id']), name: r['name'] === null ? null : String(r['name']), total: n2(r['total']) })),
      by_customer_others: n2(customers.slice(5).reduce((a, r) => a + Number(r['total']), 0)),
      by_category: categories.map((r) => ({ category: r['category'] === null ? null : String(r['category']), name_ba: r['name_ba'] === null ? null : String(r['name_ba']), name_en: r['name_en'] === null ? null : String(r['name_en']), total: n2(r['total']) })),
      year: {
        income: ytd, expenses: ytdExpenses, difference: n2(Number(ytd) - Number(ytdExpenses)), taxes_paid: await paidFor('INCOME_TAX'), contributions_paid: await paidFor('CONTRIBUTIONS'),
        invoices_issued: Number(inv['issued']), paid_on_time_percent: Number(inv['paid']) > 0 ? Math.round((Number(inv['on_time']) / Number(inv['paid'])) * 100) : null,
        avg_days_to_collect: inv['avg_days'] === null ? null : Math.round(Number(inv['avg_days']) * 10) / 10, avg_monthly_income: n2(Number(ytd) / monthsElapsed),
      },
      obligations: { month: lastClosed, items: lastClosedObligations },
    };
  }
}

export type { Tx };
