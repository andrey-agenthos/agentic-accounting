import { Injectable } from '@nestjs/common';
import { queryList, sql, type FieldDef, type ListSpec, type SQL, type Tx } from '@sp/db';
import type { EmailStatus, ListInput, ListOutput, ObligationStatus, OverviewRow, Readiness } from '@sp/contracts';
import { monthEnd, monthStart } from './months';

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });
const money = (col: string): FieldDef => f({ type: 'money', pgType: 'numeric', expr: sql.raw(`o.${col}`), currency: sql`'BAM'::text`, sortable: true });
const num = (col: string): FieldDef => f({ type: 'number', pgType: 'integer', expr: sql.raw(`o.${col}`), sortable: true });
const en = (col: string): FieldDef => f({ type: 'enum', pgType: 'text', expr: sql.raw(`o.${col}`), sortExpr: sql.raw(`o.${col}`), sortable: true });

export const OVERVIEW_LIST: ListSpec = {
  idExpr: sql`o.id`,
  searchExpr: sql`f_unaccent(lower(o.name || ' ' || coalesce(o.jib, '') || ' ' || o.owner))`,
  defaultSort: [{ field: 'name', direction: 'asc' }],
  fields: {
    name: f({ type: 'text', pgType: 'text', expr: sql`o.name`, sortExpr: sql`lower(o.name) COLLATE sp_text`, sortable: true }),
    activity_type: en('activity_type'), state: en('state'), readiness: en('readiness'), email_status: en('email_status'),
    income: money('income'), expenses: money('expenses'), difference: money('difference'),
    invoices_issued: num('invoices_issued'), invoices_paid: num('invoices_paid'),
    income_tax: money('income_tax'), contributions: money('contributions'), service_fee: money('service_fee'), total_due: money('total_due'),
    limit_percent: num('limit_percent'), review_count: num('review_count'),
  },
};

export type OverviewParams = {
  month: string;
  allowOpenMonth: boolean;
  /** ACCOUNTANT: only assigned SPs. */
  assignedTo?: string | undefined;
  /** One SP (detail, preview) or an explicit set (the run). */
  spIds?: string[] | undefined;
};

/**
 * The month of every SP in one statement (business 6.2, AC-6.1): the same sources as the dedicated screens, never a
 * second formula. `o.total_due`, `o.state` and `o.readiness` are derived once here and reused by the list, the run
 * readiness and the start of the run, so the three can never disagree (AC-8.3).
 */
export function overviewFrom(p: OverviewParams): SQL {
  const from = monthStart(p.month);
  const to = monthEnd(p.month);
  const ys = `${p.month.slice(0, 4)}-01-01`;
  const who: SQL[] = [sql`sp.status IN ('ACTIVE','PAUSED')`];
  if (p.assignedTo) who.push(sql`sp.id IN (SELECT sp_id FROM sp_assignment WHERE user_id = ${p.assignedTo})`);
  if (p.spIds) who.push(p.spIds.length > 0 ? sql`sp.id IN (${sql.join(p.spIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`FALSE`);
  return sql`FROM (
    SELECT b.*,
      (b.month_due + b.arrears)::numeric(14,2) AS total_due,
      CASE WHEN b.email_status = 'SENT' AND NOT b.changed_after_send THEN 'emailed'
           WHEN NOT b.statements_ok THEN 'missing_statement'
           WHEN b.review_count > 0 THEN 'review' ELSE 'ready' END AS state,
      CASE WHEN b.over_limit THEN 'OVER_LIMIT'
           WHEN b.email_status IN ('SENT','QUEUED') AND NOT b.changed_after_send THEN 'ALREADY_SENT'
           WHEN b.month_due + b.arrears = 0 THEN 'NOTHING_TO_PAY'
           WHEN b.contact_email IS NULL OR b.contact_email = '' THEN 'NO_EMAIL'
           WHEN (b.income_tax + b.contributions) > 0 AND NOT b.data_ok THEN 'MISSING_DATA'
           WHEN NOT b.statements_ok THEN 'MISSING_STATEMENT'
           WHEN b.review_count > 0 AND NOT ${p.allowOpenMonth} THEN 'OPEN_QUESTIONS'
           ELSE 'READY' END AS readiness
    FROM (
      SELECT sp.id, sp.name, sp.jib, sp.owner_name AS owner, sp.activity_type, sp.status AS sp_status, sp.contact_email, sp.second_email,
        (sp.over_limit_since IS NOT NULL AND extract(year FROM sp.over_limit_since) = extract(year FROM ${to}::date) AND sp.over_limit_since <= ${to}::date) AS over_limit,
        (sp.jmbg IS NOT NULL AND sp.municipality IS NOT NULL) AS data_ok,
        inc.income, exp.expenses, (inc.income - exp.expenses)::numeric(14,2) AS difference,
        iss.issued AS invoices_issued, iss.issued_amount AS invoices_issued_amount, pd.paid AS invoices_paid, pd.paid_amount AS invoices_paid_amount,
        ytd.ytd AS limit_ytd, floor(ytd.ytd / 1000)::int AS limit_percent,
        ob.income_tax, ob.income_tax_status, ob.contributions, ob.contributions_status, ob.service_fee, ob.service_fee_status,
        ob.month_due, ob.arrears, ob.month_amount,
        st.through AS statements_through, coalesce(st.through >= ${to}::date, FALSE) AS statements_ok,
        rv.n AS review_count,
        coalesce(em.status, 'NOT_SENT') AS email_status, em.sent_at AS email_sent_at,
        (sent.id IS NOT NULL AND sent.month_amount <> ob.month_amount) AS changed_after_send
      FROM sp
      LEFT JOIN LATERAL (SELECT coalesce(sum(total), 0)::numeric(14,2) AS income FROM income_entry WHERE sp_id = sp.id AND status = 'ACTIVE' AND posted_at BETWEEN ${from}::date AND ${to}::date) inc ON TRUE
      LEFT JOIN LATERAL (SELECT coalesce(sum(amount_bam), 0)::numeric(14,2) AS expenses FROM expense WHERE sp_id = sp.id AND date BETWEEN ${from}::date AND ${to}::date) exp ON TRUE
      LEFT JOIN LATERAL (SELECT coalesce(sum(total), 0)::numeric(14,2) AS ytd FROM income_entry WHERE sp_id = sp.id AND status = 'ACTIVE' AND posted_at BETWEEN ${ys}::date AND ${to}::date) ytd ON TRUE
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS issued, coalesce(sum(CASE WHEN currency = 'BAM' THEN total ELSE coalesce(total_bam, 0) END), 0)::numeric(14,2) AS issued_amount
        FROM invoice WHERE sp_id = sp.id AND type = 'INVOICE' AND status NOT IN ('DRAFT','CANCELLED') AND issue_date BETWEEN ${from}::date AND ${to}::date) iss ON TRUE
      LEFT JOIN LATERAL (
        SELECT count(DISTINCT p.invoice_id)::int AS paid,
          coalesce(sum(CASE WHEN i.currency = 'BAM' THEN p.amount WHEN i.total > 0 THEN round(p.amount * coalesce(i.total_bam, 0) / i.total, 2) ELSE 0 END), 0)::numeric(14,2) AS paid_amount
        FROM invoice_payment p JOIN invoice i ON i.id = p.invoice_id WHERE p.sp_id = sp.id AND p.paid_on BETWEEN ${from}::date AND ${to}::date) pd ON TRUE
      LEFT JOIN LATERAL (
        SELECT coalesce(sum(amount) FILTER (WHERE kind = 'INCOME_TAX' AND period = ${p.month}), 0)::numeric(14,2) AS income_tax,
          max(status) FILTER (WHERE kind = 'INCOME_TAX' AND period = ${p.month}) AS income_tax_status,
          coalesce(sum(amount) FILTER (WHERE kind = 'CONTRIBUTIONS' AND period = ${p.month}), 0)::numeric(14,2) AS contributions,
          max(status) FILTER (WHERE kind = 'CONTRIBUTIONS' AND period = ${p.month}) AS contributions_status,
          coalesce(sum(amount) FILTER (WHERE kind = 'SERVICE_FEE' AND period = ${p.month}), 0)::numeric(14,2) AS service_fee,
          max(status) FILTER (WHERE kind = 'SERVICE_FEE' AND period = ${p.month}) AS service_fee_status,
          coalesce(sum(amount - paid_amount) FILTER (WHERE period = ${p.month} AND status IN ('OPEN','PAID_PARTLY')), 0)::numeric(14,2) AS month_due,
          coalesce(sum(amount - paid_amount) FILTER (WHERE period < ${p.month} AND status IN ('OPEN','PAID_PARTLY')), 0)::numeric(14,2) AS arrears,
          coalesce(sum(amount) FILTER (WHERE period = ${p.month}), 0)::numeric(14,2) AS month_amount
        FROM obligation WHERE sp_id = sp.id AND period <= ${p.month}) ob ON TRUE
      LEFT JOIN LATERAL (SELECT max(period_to) AS through FROM statement WHERE sp_id = sp.id AND status IN ('PARSED','BOOKED')) st ON TRUE
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS n FROM statement_line l JOIN statement s ON s.id = l.statement_id
        WHERE l.sp_id = sp.id AND s.status <> 'DELETED' AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION')) rv ON TRUE
      LEFT JOIN LATERAL (SELECT status, sent_at FROM obligation_email WHERE sp_id = sp.id AND period = ${p.month} ORDER BY created_at DESC, id DESC LIMIT 1) em ON TRUE
      LEFT JOIN LATERAL (SELECT id, month_amount FROM obligation_email WHERE sp_id = sp.id AND period = ${p.month} AND status = 'SENT' ORDER BY created_at DESC, id DESC LIMIT 1) sent ON TRUE
      WHERE ${sql.join(who, sql` AND `)}
    ) b
  ) o`;
}

const SELECT = sql`o.id, o.name, o.jib, o.owner, o.activity_type, o.sp_status, o.income, o.expenses, o.difference,
  o.invoices_issued, o.invoices_issued_amount, o.invoices_paid, o.invoices_paid_amount, o.limit_ytd, o.limit_percent,
  o.income_tax, o.income_tax_status, o.contributions, o.contributions_status, o.service_fee, o.service_fee_status, o.arrears, o.total_due,
  o.statements_through::text AS statements_through, o.statements_ok, o.review_count, o.email_status, o.email_sent_at, o.changed_after_send, o.state, o.readiness, o.over_limit,
  o.contact_email, o.second_email, o.month_amount`;

export type OverviewRaw = OverviewRow & { contact_email: string | null; second_email: string | null; month_amount: string };

export function toOverviewRow(r: Raw): OverviewRaw {
  const sent = r['email_sent_at'];
  return {
    id: String(r['id']), name: String(r['name']), jib: str(r['jib']), owner: String(r['owner']), activity_type: str(r['activity_type']) as OverviewRow['activity_type'],
    sp_status: String(r['sp_status']), income: String(r['income']), expenses: String(r['expenses']), difference: String(r['difference']),
    invoices_issued: Number(r['invoices_issued']), invoices_issued_amount: String(r['invoices_issued_amount']),
    invoices_paid: Number(r['invoices_paid']), invoices_paid_amount: String(r['invoices_paid_amount']),
    limit_ytd: String(r['limit_ytd']), limit_percent: Number(r['limit_percent']),
    income_tax: String(r['income_tax']), income_tax_status: str(r['income_tax_status']) as ObligationStatus | null,
    contributions: String(r['contributions']), contributions_status: str(r['contributions_status']) as ObligationStatus | null,
    service_fee: String(r['service_fee']), service_fee_status: str(r['service_fee_status']) as ObligationStatus | null,
    arrears: String(r['arrears']), total_due: String(r['total_due']),
    statements_through: str(r['statements_through']), statements_ok: Boolean(r['statements_ok']), review_count: Number(r['review_count']),
    email_status: String(r['email_status']) as EmailStatus, email_sent_at: sent ? (sent instanceof Date ? sent.toISOString() : String(sent)) : null,
    changed_after_send: Boolean(r['changed_after_send']), state: r['state'] as OverviewRow['state'], readiness: r['readiness'] as Readiness, over_limit: Boolean(r['over_limit']),
    contact_email: str(r['contact_email']), second_email: str(r['second_email']), month_amount: String(r['month_amount']),
  };
}

@Injectable()
export class OverviewRepository {
  list(tx: Tx, p: OverviewParams, input: ListInput): Promise<ListOutput<OverviewRow>> {
    return queryList(tx, OVERVIEW_LIST, input, { select: SELECT, from: overviewFrom(p), mapRow: (r) => {
      const { contact_email: _a, second_email: _b, month_amount: _c, ...row } = toOverviewRow(r);
      return row;
    } });
  }

  async rows(tx: Tx, p: OverviewParams): Promise<OverviewRaw[]> {
    const r = await tx.execute(sql`SELECT ${SELECT} ${overviewFrom(p)} ORDER BY lower(o.name)`);
    return (r.rows as Raw[]).map(toOverviewRow);
  }
}
