import { Injectable } from '@nestjs/common';
import { queryList, sql, type FieldDef, type ListSpec, type SQL, type Tx } from '@sp/db';
import type { EmailStatus, ListInput, ListOutput, ObligationStatus, OverviewIssue, OverviewRow, Readiness } from '@sp/contracts';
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
    activity_type: en('activity_type'), tax_regime: en('tax_regime'), pdv_status: en('pdv_status'), state: en('state'), readiness: en('readiness'), email_status: en('email_status'),
    income: money('income'), expenses: money('expenses'), difference: money('difference'),
    invoices_issued: num('invoices_issued'), invoices_paid: num('invoices_paid'),
    income_tax: money('income_tax'), contributions: money('contributions'), vat: money('vat'), service_fee: money('service_fee'),
    income_tax_unpaid: money('income_tax_unpaid'), contributions_unpaid: money('contributions_unpaid'), vat_unpaid: money('vat_unpaid'), service_fee_unpaid: money('service_fee_unpaid'), arrears: money('arrears'), total_due: money('total_due'),
    limit_percent: num('limit_percent'), review_count: num('review_count'), open_count: num('open_count'),
    tax_filed: f({ type: 'boolean', pgType: 'boolean', expr: sql`o.tax_filed`, sortable: true }),
    contributions_filed: f({ type: 'boolean', pgType: 'boolean', expr: sql`o.contributions_filed`, sortable: true }),
    vat_filed: f({ type: 'boolean', pgType: 'boolean', expr: sql`o.vat_filed`, sortable: true }),
  },
};

export type OverviewParams = {
  month: string;
  allowOpenMonth: boolean;
  /** Sarajevo today: what is late, and whether the month is over. */
  today: string;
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
    SELECT c.*,
      (c.f_missing_statement::int + (c.review_count - c.waiting_sp_count) + c.f_missing_data::int + c.f_no_contact::int + c.f_send_failed::int
        + c.changed_after_send::int + c.late_count + c.f_tax_unfiled::int + c.f_contributions_unfiled::int + c.f_vat_unfiled::int + c.over_limit::int) AS open_count,
      CASE WHEN c.f_missing_statement OR c.f_missing_data OR c.f_no_contact OR (c.review_count > 0 AND NOT ${p.allowOpenMonth}) THEN 'blocked'
           WHEN c.total_due > 0 AND (c.email_status NOT IN ('SENT','QUEUED') OR c.changed_after_send) THEN 'ready'
           WHEN c.late_count > 0 THEN 'late'
           WHEN c.total_due > 0 THEN 'notified'
           WHEN c.f_tax_unfiled OR c.f_contributions_unfiled OR c.f_vat_unfiled THEN 'unfiled'
           ELSE 'done' END AS state
    FROM (
    SELECT b.*,
      (b.month_due + b.arrears)::numeric(14,2) AS total_due,
      -- The month checks (business 6.2.1, tech 13.8): the only place they are computed.
      NOT b.statements_ok AS f_missing_statement,
      ((b.income_tax + b.contributions + b.vat) > 0 AND NOT b.data_ok) AS f_missing_data,
      ((b.month_due + b.arrears) > 0 AND (b.contact_email IS NULL OR b.contact_email = '')) AS f_no_contact,
      (b.email_status = 'FAILED') AS f_send_failed,
      (b.month_over AND b.income_tax > 0 AND NOT b.tax_filed) AS f_tax_unfiled,
      (b.month_over AND b.contributions > 0 AND NOT b.contributions_filed) AS f_contributions_unfiled,
      (b.month_over AND b.vat > 0 AND NOT b.vat_filed) AS f_vat_unfiled,
      CASE WHEN b.over_limit THEN 'OVER_LIMIT'
           WHEN b.email_status IN ('SENT','QUEUED') AND NOT b.changed_after_send THEN 'ALREADY_SENT'
           WHEN b.month_due + b.arrears = 0 THEN 'NOTHING_TO_PAY'
           WHEN b.contact_email IS NULL OR b.contact_email = '' THEN 'NO_EMAIL'
           WHEN (b.income_tax + b.contributions + b.vat) > 0 AND NOT b.data_ok THEN 'MISSING_DATA'
           WHEN NOT b.statements_ok THEN 'MISSING_STATEMENT'
           WHEN b.review_count > 0 AND NOT ${p.allowOpenMonth} THEN 'OPEN_QUESTIONS'
           ELSE 'READY' END AS readiness
    FROM (
      SELECT sp.id, sp.name, sp.jib, sp.owner_name AS owner, sp.activity_type, sp.tax_regime, sp.pdv_status, sp.status AS sp_status, sp.contact_email, sp.second_email,
        (sp.over_limit_since IS NOT NULL AND extract(year FROM sp.over_limit_since) = extract(year FROM ${to}::date) AND sp.over_limit_since <= ${to}::date) AS over_limit,
        (sp.jmbg IS NOT NULL AND sp.municipality IS NOT NULL AND (sp.pdv_status <> 'IN_PDV' OR sp.pdv_number IS NOT NULL)) AS data_ok,
        inc.income, exp.expenses, (inc.income - exp.expenses)::numeric(14,2) AS difference,
        iss.issued AS invoices_issued, iss.issued_amount AS invoices_issued_amount, pd.paid AS invoices_paid, pd.paid_amount AS invoices_paid_amount,
        ytd.ytd AS limit_ytd, floor(ytd.ytd / 1000)::int AS limit_percent,
        ob.income_tax, ob.income_tax_status, ob.contributions, ob.contributions_status, ob.vat, ob.vat_status, ob.service_fee, ob.service_fee_status,
        ob.month_due, ob.arrears, ob.month_amount, ob.income_tax_unpaid, ob.contributions_unpaid, ob.vat_unpaid, ob.service_fee_unpaid,
        st.through AS statements_through, coalesce(st.through >= ${to}::date, FALSE) AS statements_ok,
        rv.n AS review_count, rv.waiting AS waiting_sp_count, ob.late_count,
        coalesce(fl.tax, FALSE) AS tax_filed, coalesce(fl.contributions, FALSE) AS contributions_filed, coalesce(fl.vat, FALSE) AS vat_filed,
        (${to}::date < ${p.today}::date) AS month_over,
        coalesce(ob.tax_due < ${p.today}::date, FALSE) AS tax_overdue, coalesce(ob.contributions_due < ${p.today}::date, FALSE) AS contributions_overdue,
        coalesce(ob.vat_due < ${p.today}::date, FALSE) AS vat_overdue,
        coalesce(em.status, 'NOT_SENT') AS email_status, em.sent_at AS email_sent_at,
        (sent.id IS NOT NULL AND sent.month_amount <> ob.month_amount) AS changed_after_send
      FROM sp
      LEFT JOIN LATERAL (SELECT coalesce(sum(total), 0)::numeric(14,2) AS income FROM income_entry WHERE sp_id = sp.id AND status = 'ACTIVE' AND posted_at BETWEEN ${from}::date AND ${to}::date) inc ON TRUE
      LEFT JOIN LATERAL (SELECT coalesce(sum(amount_bam), 0)::numeric(14,2) AS expenses FROM expense WHERE sp_id = sp.id AND status = 'ACTIVE' AND date BETWEEN ${from}::date AND ${to}::date) exp ON TRUE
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
          coalesce(sum(amount) FILTER (WHERE kind = 'VAT' AND period = ${p.month}), 0)::numeric(14,2) AS vat,
          max(status) FILTER (WHERE kind = 'VAT' AND period = ${p.month}) AS vat_status,
          coalesce(sum(amount) FILTER (WHERE kind = 'SERVICE_FEE' AND period = ${p.month}), 0)::numeric(14,2) AS service_fee,
          max(status) FILTER (WHERE kind = 'SERVICE_FEE' AND period = ${p.month}) AS service_fee_status,
          coalesce(sum(amount - paid_amount) FILTER (WHERE period = ${p.month} AND status IN ('OPEN','PAID_PARTLY')), 0)::numeric(14,2) AS month_due,
          -- month_due split by kind: the items of "Ukupno za uplatu" on the send run.
          coalesce(sum(amount - paid_amount) FILTER (WHERE kind = 'INCOME_TAX' AND period = ${p.month} AND status IN ('OPEN','PAID_PARTLY')), 0)::numeric(14,2) AS income_tax_unpaid,
          coalesce(sum(amount - paid_amount) FILTER (WHERE kind = 'CONTRIBUTIONS' AND period = ${p.month} AND status IN ('OPEN','PAID_PARTLY')), 0)::numeric(14,2) AS contributions_unpaid,
          coalesce(sum(amount - paid_amount) FILTER (WHERE kind = 'VAT' AND period = ${p.month} AND status IN ('OPEN','PAID_PARTLY')), 0)::numeric(14,2) AS vat_unpaid,
          coalesce(sum(amount - paid_amount) FILTER (WHERE kind = 'SERVICE_FEE' AND period = ${p.month} AND status IN ('OPEN','PAID_PARTLY')), 0)::numeric(14,2) AS service_fee_unpaid,
          coalesce(sum(amount - paid_amount) FILTER (WHERE period < ${p.month} AND status IN ('OPEN','PAID_PARTLY')), 0)::numeric(14,2) AS arrears,
          coalesce(sum(amount) FILTER (WHERE period = ${p.month}), 0)::numeric(14,2) AS month_amount,
          count(*) FILTER (WHERE status IN ('OPEN','PAID_PARTLY') AND due_date < ${p.today}::date)::int AS late_count,
          min(due_date) FILTER (WHERE kind = 'INCOME_TAX' AND period = ${p.month}) AS tax_due,
          min(due_date) FILTER (WHERE kind = 'CONTRIBUTIONS' AND period = ${p.month}) AS contributions_due,
          min(due_date) FILTER (WHERE kind = 'VAT' AND period = ${p.month}) AS vat_due
        FROM obligation WHERE sp_id = sp.id AND period <= ${p.month}) ob ON TRUE
      LEFT JOIN LATERAL (
        SELECT bool_or(kind = 'INCOME_TAX') AS tax, bool_or(kind = 'CONTRIBUTIONS') AS contributions, bool_or(kind = 'VAT') AS vat
        FROM month_filing WHERE sp_id = sp.id AND period = ${p.month}) fl ON TRUE
      LEFT JOIN LATERAL (SELECT max(period_to) AS through FROM statement WHERE sp_id = sp.id AND status IN ('PARSED','BOOKED')) st ON TRUE
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS n, count(*) FILTER (WHERE l.ask_sp)::int AS waiting FROM statement_line l JOIN statement s ON s.id = l.statement_id
        WHERE l.sp_id = sp.id AND s.status <> 'DELETED' AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION')) rv ON TRUE
      LEFT JOIN LATERAL (SELECT status, sent_at FROM obligation_email WHERE sp_id = sp.id AND period = ${p.month} ORDER BY created_at DESC, id DESC LIMIT 1) em ON TRUE
      LEFT JOIN LATERAL (SELECT id, month_amount FROM obligation_email WHERE sp_id = sp.id AND period = ${p.month} AND status = 'SENT' ORDER BY created_at DESC, id DESC LIMIT 1) sent ON TRUE
      WHERE ${sql.join(who, sql` AND `)}
    ) b
    ) c
  ) o`;
}

const SELECT = sql`o.id, o.name, o.jib, o.owner, o.activity_type, o.tax_regime, o.pdv_status, o.sp_status, o.income, o.expenses, o.difference,
  o.invoices_issued, o.invoices_issued_amount, o.invoices_paid, o.invoices_paid_amount, o.limit_ytd, o.limit_percent,
  o.income_tax, o.income_tax_status, o.contributions, o.contributions_status, o.vat, o.vat_status, o.service_fee, o.service_fee_status, o.income_tax_unpaid, o.contributions_unpaid, o.vat_unpaid, o.service_fee_unpaid, o.arrears, o.total_due,
  o.statements_through::text AS statements_through, o.statements_ok, o.review_count, o.waiting_sp_count, o.late_count, o.tax_filed, o.contributions_filed, o.vat_filed,
  o.open_count, o.f_missing_statement, o.f_missing_data, o.f_no_contact, o.f_send_failed, o.f_tax_unfiled, o.f_contributions_unfiled, o.f_vat_unfiled,
  o.tax_overdue, o.contributions_overdue, o.vat_overdue, o.email_status, o.email_sent_at, o.changed_after_send, o.state, o.readiness, o.over_limit,
  o.contact_email, o.second_email, o.month_amount`;

export type OverviewRaw = OverviewRow & { contact_email: string | null; second_email: string | null; month_amount: string };

/**
 * The month checks as items (business 6.2.1, tech 13.8): the only mapping from the query's flags to what the overview,
 * the panel and "Čeka vas" show. Worst first; `count` is units of work.
 */
export function monthIssues(r: Raw, allowOpenMonth: boolean): OverviewIssue[] {
  const n = (k: string) => Number(r[k] ?? 0);
  const b = (k: string) => Boolean(r[k]);
  const mine = n('review_count') - n('waiting_sp_count');
  const out: OverviewIssue[] = [];
  const add = (code: OverviewIssue['code'], on: boolean, severity: OverviewIssue['severity'], blocks: boolean, count = 1) => {
    if (on && count > 0) out.push({ code, severity, count, blocks });
  };
  add('missing_statement', b('f_missing_statement'), 'danger', true);
  add('missing_data', b('f_missing_data'), 'danger', true);
  add('no_contact', b('f_no_contact'), 'danger', true);
  add('send_failed', b('f_send_failed'), 'danger', false);
  add('late', n('late_count') > 0, 'danger', false, n('late_count'));
  add('over_limit', b('over_limit'), 'danger', false);
  add('open_lines', mine > 0, 'warning', !allowOpenMonth, mine);
  add('changed_after_send', b('changed_after_send'), 'warning', false);
  add('tax_unfiled', b('f_tax_unfiled'), b('tax_overdue') ? 'danger' : 'warning', false);
  add('contributions_unfiled', b('f_contributions_unfiled'), b('contributions_overdue') ? 'danger' : 'warning', false);
  add('vat_unfiled', b('f_vat_unfiled'), b('vat_overdue') ? 'danger' : 'warning', false);
  add('waiting_sp', n('waiting_sp_count') > 0, 'info', !allowOpenMonth, n('waiting_sp_count'));
  const rank = { danger: 0, warning: 1, info: 2 } as const;
  return out.sort((x, y) => rank[x.severity] - rank[y.severity]);
}

export function toOverviewRow(r: Raw, allowOpenMonth: boolean): OverviewRaw {
  const sent = r['email_sent_at'];
  return {
    id: String(r['id']), name: String(r['name']), jib: str(r['jib']), owner: String(r['owner']), activity_type: str(r['activity_type']) as OverviewRow['activity_type'],
    tax_regime: String(r['tax_regime']) as OverviewRow['tax_regime'], pdv_status: String(r['pdv_status']) as OverviewRow['pdv_status'],
    sp_status: String(r['sp_status']), income: String(r['income']), expenses: String(r['expenses']), difference: String(r['difference']),
    invoices_issued: Number(r['invoices_issued']), invoices_issued_amount: String(r['invoices_issued_amount']),
    invoices_paid: Number(r['invoices_paid']), invoices_paid_amount: String(r['invoices_paid_amount']),
    limit_ytd: String(r['limit_ytd']), limit_percent: Number(r['limit_percent']),
    income_tax: String(r['income_tax']), income_tax_status: str(r['income_tax_status']) as ObligationStatus | null,
    contributions: String(r['contributions']), contributions_status: str(r['contributions_status']) as ObligationStatus | null,
    vat: String(r['vat']), vat_status: str(r['vat_status']) as ObligationStatus | null,
    service_fee: String(r['service_fee']), service_fee_status: str(r['service_fee_status']) as ObligationStatus | null,
    income_tax_unpaid: String(r['income_tax_unpaid']), contributions_unpaid: String(r['contributions_unpaid']), vat_unpaid: String(r['vat_unpaid']), service_fee_unpaid: String(r['service_fee_unpaid']),
    arrears: String(r['arrears']), total_due: String(r['total_due']),
    statements_through: str(r['statements_through']), statements_ok: Boolean(r['statements_ok']), review_count: Number(r['review_count']),
    waiting_sp_count: Number(r['waiting_sp_count']), late_count: Number(r['late_count']), tax_filed: Boolean(r['tax_filed']), contributions_filed: Boolean(r['contributions_filed']), vat_filed: Boolean(r['vat_filed']),
    open_count: Number(r['open_count']), issues: monthIssues(r, allowOpenMonth),
    email_status: String(r['email_status']) as EmailStatus, email_sent_at: sent ? (sent instanceof Date ? sent.toISOString() : String(sent)) : null,
    changed_after_send: Boolean(r['changed_after_send']), state: r['state'] as OverviewRow['state'], readiness: r['readiness'] as Readiness, over_limit: Boolean(r['over_limit']),
    contact_email: str(r['contact_email']), second_email: str(r['second_email']), month_amount: String(r['month_amount']),
  };
}

@Injectable()
export class OverviewRepository {
  list(tx: Tx, p: OverviewParams, input: ListInput): Promise<ListOutput<OverviewRow>> {
    return queryList(tx, OVERVIEW_LIST, input, { select: SELECT, from: overviewFrom(p), mapRow: (r) => {
      const { contact_email: _a, second_email: _b, month_amount: _c, ...row } = toOverviewRow(r, p.allowOpenMonth);
      return row;
    } });
  }

  async rows(tx: Tx, p: OverviewParams): Promise<OverviewRaw[]> {
    const r = await tx.execute(sql`SELECT ${SELECT} ${overviewFrom(p)} ORDER BY lower(o.name)`);
    return (r.rows as Raw[]).map((x) => toOverviewRow(x, p.allowOpenMonth));
  }
}
