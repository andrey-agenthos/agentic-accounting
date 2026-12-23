import { Injectable } from '@nestjs/common';
import { queryList, sql, type FieldDef, type ListSpec, type SQL, type Tx } from '@sp/db';
import {
  DEFAULT_DUE_SOON_DAYS, DEFAULT_SEND_DAY, DEFAULT_STMT_MISSING_DAY, MONTH_TASKS, daysBetween, sendDayOf, severityAtRisk, severityFromDue,
  type AtRisk, type AtRiskKind, type EmailStatus, type ListInput, type ListOutput, type MissingField, type MonthStepInfo, type ObligationStatus, type OverviewIssue, type OverviewRow, type Readiness, type StepState,
} from '@sp/contracts';
import { legalDues, type LegalDues } from './legal-dues';
import { addMonths, monthEnd, monthStart } from './months';

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });
const money = (col: string): FieldDef => f({ type: 'money', pgType: 'numeric', expr: sql.raw(`o.${col}`), currency: sql`'BAM'::text`, sortable: true });
const num = (col: string): FieldDef => f({ type: 'number', pgType: 'integer', expr: sql.raw(`o.${col}`), sortable: true });
const en = (col: string): FieldDef => f({ type: 'enum', pgType: 'text', expr: sql.raw(`o.${col}`), sortExpr: sql.raw(`o.${col}`), sortable: true });
const date = (col: string): FieldDef => f({ type: 'date', pgType: 'date', expr: sql.raw(`o.${col}`), sortable: true });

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
    sp_status: en('sp_status'),
    statement_expected_until: date('statement_expected_until'), statements_through: date('statements_through'), pay_due: date('pay_due'),
    email_sent_at: f({ type: 'date', pgType: 'date', expr: sql`(o.email_sent_at AT TIME ZONE 'Europe/Sarajevo')::date`, sortable: true }),
    bucket: en('bucket'), prepare_state: en('prep_state'), send_state: en('send_state'), pay_state: en('pay_state'), file_state: en('file_state'),
    tax_filed: f({ type: 'boolean', pgType: 'boolean', expr: sql`o.tax_filed`, sortable: true }),
    contributions_filed: f({ type: 'boolean', pgType: 'boolean', expr: sql`o.contributions_filed`, sortable: true }),
    vat_filed: f({ type: 'boolean', pgType: 'boolean', expr: sql`o.vat_filed`, sortable: true }),
  },
};

/** The deadlines of tasks where no firm settings are at hand (the send worker and the reminder only read readiness, not tasks). */
export const defaultTiming = (month: string): Pick<OverviewParams, 'sendDay' | 'soonDays' | 'stmtMissingDay' | 'dues'> => ({
  sendDay: sendDayOf(month, DEFAULT_SEND_DAY), soonDays: DEFAULT_DUE_SOON_DAYS, stmtMissingDay: sendDayOf(month, DEFAULT_STMT_MISSING_DAY), dues: legalDues(month),
});

export type OverviewParams = {
  month: string;
  allowOpenMonth: boolean;
  /** Sarajevo today: what is late, and whether the month is over. */
  today: string;
  /** The send day of the month after `month` (`notify.email_run_reminder_day`): the deadline of Priprema and Slanje (business 28.3). */
  sendDay: string;
  /** `notify.due_days_before` (first value): an unpaid obligation this close to its due date is a task. */
  soonDays: number;
  /** `notify.stmt_missing_day` of the month after `month`: the last day a statement expected by email may still be on its way (business 30.4, R-30.8). */
  stmtMissingDay: string;
  /** The legal due dates of `month`: what the tasks put at risk, and what ends the arrival window early. */
  dues: LegalDues;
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
  const sendLate = p.today > p.sendDay;
  const windowFrom = monthStart(addMonths(p.month, 1));
  const legalEnd = (due: string): SQL => sql`(${due}::date - ${p.soonDays}::int)`;
  return sql`FROM (
    SELECT e.*,
      -- Where the SP stands in the month (business 28.13.6, R-28.28): exclusive buckets that add up to the active SPs.
      CASE WHEN e.open_count = 0 THEN CASE WHEN e.statement_expected_until IS NOT NULL THEN 'waiting_statement' WHEN 'waiting' IN (e.prep_state, e.send_state, e.pay_state, e.file_state) THEN 'waiting_sp' ELSE 'done' END
           WHEN e.open_count = 1 AND e.f_ready_to_send THEN 'ready'
           ELSE 'yours' END AS bucket
    FROM (
    SELECT d.*,
      (d.prep_count + d.send_count + d.pay_count + d.file_count + d.over_limit::int) AS open_count,
      CASE WHEN d.f_blocked THEN 'blocked'
           WHEN d.total_due > 0 AND (d.email_status NOT IN ('SENT','QUEUED') OR d.changed_after_send) THEN 'ready'
           WHEN d.late_count > 0 THEN 'late'
           WHEN d.total_due > 0 THEN 'notified'
           WHEN d.f_tax_unfiled OR d.f_contributions_unfiled OR d.f_vat_unfiled THEN 'unfiled'
           ELSE 'done' END AS state,
      -- The four steps of the month (business 28.3, 28.4): done / yours / late / waiting / not_yet, derived next to state.
      CASE WHEN d.prep_count > 0 THEN CASE WHEN ${sendLate} THEN 'late' ELSE 'yours' END
           WHEN d.statement_expected_until IS NOT NULL OR (d.review_count > 0 AND NOT ${p.allowOpenMonth}) THEN 'waiting'
           ELSE 'done' END AS prep_state,
      CASE WHEN d.f_send_failed THEN 'late'
           WHEN d.f_ready_to_send OR d.changed_after_send THEN CASE WHEN ${sendLate} THEN 'late' ELSE 'yours' END
           WHEN d.email_status IN ('SENT','QUEUED') THEN 'done'
           ELSE 'not_yet' END AS send_state,
      CASE WHEN d.unpaid_count = 0 THEN 'done'
           WHEN d.pay_due < ${p.today}::date THEN 'late'
           WHEN d.pay_due <= ${p.today}::date + ${p.soonDays}::int THEN 'yours'
           WHEN d.email_status IN ('SENT','QUEUED') THEN 'waiting'
           ELSE 'not_yet' END AS pay_state,
      CASE WHEN d.file_count > 0 THEN
             CASE WHEN (d.f_tax_unfiled AND d.tax_overdue) OR (d.f_contributions_unfiled AND d.contributions_overdue) OR (d.f_vat_unfiled AND d.vat_overdue) THEN 'late' ELSE 'yours' END
           WHEN d.statement_expected_until IS NOT NULL AND d.contributions > 0 AND NOT d.contributions_filed THEN 'not_yet'
           WHEN NOT d.month_over AND ((d.income_tax > 0 AND NOT d.tax_filed) OR (d.contributions > 0 AND NOT d.contributions_filed) OR (d.vat > 0 AND NOT d.vat_filed)) THEN 'not_yet'
           ELSE 'done' END AS file_state,
      least(CASE WHEN d.income_tax > 0 AND NOT d.tax_filed THEN d.tax_due END, CASE WHEN d.contributions > 0 AND NOT d.contributions_filed THEN d.contributions_due END,
            CASE WHEN d.vat > 0 AND NOT d.vat_filed THEN d.vat_due END) AS file_due
    FROM (
    SELECT c.*,
      -- Open tasks per step, rows and not units (business 28.6, tech 13.9): missing data and missing contact are one task.
      (c.f_missing_statement::int + (c.review_count > c.waiting_sp_count)::int + (c.f_missing_data OR c.f_no_contact)::int) AS prep_count,
      (c.f_send_failed::int + c.f_ready_to_send::int + c.changed_after_send::int) AS send_count,
      (c.unpaid_count > 0 AND c.pay_due <= ${p.today}::date + ${p.soonDays}::int)::int AS pay_count,
      (c.f_tax_unfiled::int + c.f_contributions_unfiled::int + c.f_vat_unfiled::int) AS file_count
    FROM (
    SELECT b.*,
      (b.month_due + b.arrears)::numeric(14,2) AS total_due,
      -- The month checks (business 6.2.1, tech 13.8): the only place they are computed.
      -- A statement on its way by email is nobody's task until its window passes (business 30.4); sending stays blocked by statements_ok.
      (NOT b.statements_ok AND b.statement_expected_until IS NULL) AS f_missing_statement,
      ((b.income_tax + b.contributions + b.vat) > 0 AND NOT b.data_ok) AS f_missing_data,
      ((b.month_due + b.arrears) > 0 AND (b.contact_email IS NULL OR b.contact_email = '')) AS f_no_contact,
      (b.email_status = 'FAILED') AS f_send_failed,
      (b.month_over AND b.income_tax > 0 AND NOT b.tax_filed) AS f_tax_unfiled,
      -- The contributions return waits with the statement: no task inside its arrival window (business R-30.17).
      (b.month_over AND b.contributions > 0 AND NOT b.contributions_filed AND b.statement_expected_until IS NULL) AS f_contributions_unfiled,
      (b.month_over AND b.vat > 0 AND NOT b.vat_filed) AS f_vat_unfiled,
      (NOT b.statements_ok OR ((b.income_tax + b.contributions + b.vat) > 0 AND NOT b.data_ok)
        OR ((b.month_due + b.arrears) > 0 AND (b.contact_email IS NULL OR b.contact_email = '')) OR (b.review_count > 0 AND NOT ${p.allowOpenMonth})) AS f_blocked,
      -- The send is one click away (business 28.5.2): nothing blocks it, something is owed, nothing was sent or failed, and the figures did not change.
      (NOT (NOT b.statements_ok OR ((b.income_tax + b.contributions + b.vat) > 0 AND NOT b.data_ok)
        OR ((b.month_due + b.arrears) > 0 AND (b.contact_email IS NULL OR b.contact_email = '')) OR (b.review_count > 0 AND NOT ${p.allowOpenMonth}))
        AND (b.month_due + b.arrears) > 0 AND b.email_status NOT IN ('SENT','QUEUED','FAILED') AND NOT b.changed_after_send) AS f_ready_to_send,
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
        (sp.jmbg IS NULL) AS miss_jmbg, (sp.municipality IS NULL) AS miss_municipality, (sp.pdv_status = 'IN_PDV' AND sp.pdv_number IS NULL) AS miss_pdv_number,
        inc.income, exp.expenses, (inc.income - exp.expenses)::numeric(14,2) AS difference,
        iss.issued AS invoices_issued, iss.issued_amount AS invoices_issued_amount, pd.paid AS invoices_paid, pd.paid_amount AS invoices_paid_amount,
        ytd.ytd AS limit_ytd, floor(ytd.ytd / 1000)::int AS limit_percent,
        ob.income_tax, ob.income_tax_status, ob.contributions, ob.contributions_status, ob.vat, ob.vat_status, ob.service_fee, ob.service_fee_status,
        ob.month_due, ob.arrears, ob.month_amount, ob.tax_due, ob.contributions_due, ob.vat_due, ob.unpaid_count, ob.pay_due, ob.pay_kind, ob.due_n, ob.due_amount, ob.income_tax_unpaid, ob.contributions_unpaid, ob.vat_unpaid, ob.service_fee_unpaid,
        st.through AS statements_through, coalesce(st.through >= ${to}::date, FALSE) AS statements_ok,
        CASE WHEN sw.expected AND ${p.today}::date BETWEEN ${windowFrom}::date AND sd.until THEN sd.until END AS statement_expected_until,
        CASE WHEN sw.expected AND ${p.today}::date > sd.until THEN sd.until END AS statement_was_expected,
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
          -- Unpaid obligations of this and earlier months: the Uplata step (business 28.3). due_n and due_amount are the ones late or within the soon window: the task.
          count(*) FILTER (WHERE status IN ('OPEN','PAID_PARTLY'))::int AS unpaid_count,
          min(due_date) FILTER (WHERE status IN ('OPEN','PAID_PARTLY')) AS pay_due,
          (array_agg(kind ORDER BY due_date, kind) FILTER (WHERE status IN ('OPEN','PAID_PARTLY')))[1] AS pay_kind,
          count(*) FILTER (WHERE status IN ('OPEN','PAID_PARTLY') AND due_date <= ${p.today}::date + ${p.soonDays}::int)::int AS due_n,
          coalesce(sum(amount - paid_amount) FILTER (WHERE status IN ('OPEN','PAID_PARTLY') AND due_date <= ${p.today}::date + ${p.soonDays}::int), 0)::numeric(14,2) AS due_amount,
          min(due_date) FILTER (WHERE kind = 'INCOME_TAX' AND period = ${p.month}) AS tax_due,
          min(due_date) FILTER (WHERE kind = 'CONTRIBUTIONS' AND period = ${p.month}) AS contributions_due,
          min(due_date) FILTER (WHERE kind = 'VAT' AND period = ${p.month}) AS vat_due
        FROM obligation WHERE sp_id = sp.id AND period <= ${p.month}) ob ON TRUE
      LEFT JOIN LATERAL (
        SELECT bool_or(kind = 'INCOME_TAX') AS tax, bool_or(kind = 'CONTRIBUTIONS') AS contributions, bool_or(kind = 'VAT') AS vat
        FROM month_filing WHERE sp_id = sp.id AND period = ${p.month}) fl ON TRUE
      LEFT JOIN LATERAL (SELECT max(period_to) AS through FROM statement WHERE sp_id = sp.id AND status IN ('PARSED','BOOKED')) st ON TRUE
      -- The arrival window of the statement (business R-30.7, R-30.8): its last day is the missing day, or the soon window of the earliest
      -- legal date a missing statement puts at risk (the kinds of monthAtRisk). It exists only for an SP with an earlier statement by email.
      LEFT JOIN LATERAL (SELECT least(${p.stmtMissingDay}::date, ${legalEnd(p.dues.income_tax)},
          CASE WHEN ob.contributions_unpaid > 0 THEN ${legalEnd(p.dues.contributions)} END,
          CASE WHEN ob.vat_unpaid > 0 OR sp.pdv_status = 'IN_PDV' THEN ${legalEnd(p.dues.vat)} END) AS until) sd ON TRUE
      LEFT JOIN LATERAL (SELECT (NOT coalesce(st.through >= ${to}::date, FALSE) AND sd.until >= ${windowFrom}::date
          AND EXISTS (SELECT 1 FROM statement_upload u WHERE u.sp_id = sp.id AND u.source = 'EMAIL' AND u.status = 'COMPLETED')) AS expected) sw ON TRUE
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS n, count(*) FILTER (WHERE l.ask_sp)::int AS waiting FROM statement_line l JOIN statement s ON s.id = l.statement_id
        WHERE l.sp_id = sp.id AND s.status <> 'DELETED' AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION')) rv ON TRUE
      LEFT JOIN LATERAL (SELECT status, sent_at FROM obligation_email WHERE sp_id = sp.id AND period = ${p.month} ORDER BY created_at DESC, id DESC LIMIT 1) em ON TRUE
      LEFT JOIN LATERAL (SELECT id, month_amount FROM obligation_email WHERE sp_id = sp.id AND period = ${p.month} AND status = 'SENT' ORDER BY created_at DESC, id DESC LIMIT 1) sent ON TRUE
      WHERE ${sql.join(who, sql` AND `)}
    ) b
    ) c
    ) d
    ) e
  ) o`;
}

const SELECT = sql`o.id, o.name, o.jib, o.owner, o.activity_type, o.tax_regime, o.pdv_status, o.sp_status, o.income, o.expenses, o.difference,
  o.invoices_issued, o.invoices_issued_amount, o.invoices_paid, o.invoices_paid_amount, o.limit_ytd, o.limit_percent,
  o.income_tax, o.income_tax_status, o.contributions, o.contributions_status, o.vat, o.vat_status, o.service_fee, o.service_fee_status, o.income_tax_unpaid, o.contributions_unpaid, o.vat_unpaid, o.service_fee_unpaid, o.arrears, o.total_due,
  o.statements_through::text AS statements_through, o.statements_ok, o.statement_expected_until::text AS statement_expected_until, o.statement_was_expected::text AS statement_was_expected, o.review_count, o.waiting_sp_count, o.late_count, o.tax_filed, o.contributions_filed, o.vat_filed,
  o.open_count, o.f_missing_statement, o.f_missing_data, o.f_no_contact, o.f_send_failed, o.f_tax_unfiled, o.f_contributions_unfiled, o.f_vat_unfiled,
  o.tax_overdue, o.contributions_overdue, o.vat_overdue, o.email_status, o.email_sent_at, o.changed_after_send, o.state, o.readiness, o.over_limit,
  o.contact_email, o.second_email, o.month_amount, o.bucket,
  o.prep_state, o.prep_count, o.send_state, o.send_count, o.pay_state, o.pay_count, o.pay_due::text AS pay_due, o.pay_kind, o.file_state, o.file_count, o.file_due::text AS file_due,
  o.f_ready_to_send, o.miss_jmbg, o.miss_municipality, o.miss_pdv_number, o.due_n, o.due_amount, o.tax_due::text AS tax_due, o.contributions_due::text AS contributions_due, o.vat_due::text AS vat_due`;

export type OverviewRaw = OverviewRow & { contact_email: string | null; second_email: string | null; month_amount: string };

type TaskTiming = Pick<OverviewParams, 'month' | 'today' | 'sendDay' | 'soonDays' | 'dues'>;

const PAY_KIND: Record<string, AtRiskKind> = { INCOME_TAX: 'income_tax', CONTRIBUTIONS: 'contributions', VAT: 'vat', SERVICE_FEE: 'fee' };
const isPositive = (v: unknown): boolean => Number(v ?? 0) > 0;

/**
 * What a Priprema or Slanje task of the SP puts at risk (business 28.13.3, R-28.19, R-28.23): the earliest legal due date
 * among the month's unpaid tax, contributions and PDV, and their unpaid sum. With no statement the income tax cannot be
 * computed yet, so it is at risk anyway and the sum is only the known part. When nothing unpaid is at risk the deadline
 * falls back to the send day, as a target.
 */
export function monthAtRisk(r: Raw, t: Pick<TaskTiming, 'dues' | 'sendDay'>): { at_risk: AtRisk; amount: string | null; amount_partial: boolean } {
  const dues = t.dues;
  // Not `f_missing_statement`: inside the arrival window there is no such task, but the tax is just as unknown for the other ones (AC-30.5).
  const noStatement = !r['statements_ok'];
  const kinds: (keyof typeof dues)[] = [];
  if (isPositive(r['income_tax_unpaid']) || noStatement) kinds.push('income_tax');
  if (isPositive(r['contributions_unpaid'])) kinds.push('contributions');
  if (isPositive(r['vat_unpaid']) || (noStatement && r['pdv_status'] === 'IN_PDV')) kinds.push('vat');
  const sum = ['income_tax_unpaid', 'contributions_unpaid', 'vat_unpaid'].reduce((a, k) => a + Math.round(Number(r[k] ?? 0) * 100), 0);
  const amount = sum > 0 || noStatement ? (sum / 100).toFixed(2) : null;
  const first = kinds.map((k) => ({ kind: k, due: dues[k] })).sort((a, b) => a.due.localeCompare(b.due) || a.kind.localeCompare(b.kind))[0];
  return { at_risk: first ?? { kind: 'send_target', due: t.sendDay }, amount, amount_partial: noStatement };
}

/**
 * The month checks as tasks (business 28.5, 28.13, tech 13.9): the only mapping from the query's flags to what the overview,
 * the panel and "Čeka vas" show. Each task is one row of `MONTH_TASKS`: its step comes from there; its deadline is the legal
 * date it puts at risk (R-28.19); its tone comes from that date (`severityAtRisk` for Priprema and Slanje, `severityFromDue`
 * for the rest); nothing is set by hand. Ordered by deadline, none last.
 */
export function monthIssues(r: Raw, t: TaskTiming): OverviewIssue[] {
  const n = (k: string) => Number(r[k] ?? 0);
  const b = (k: string) => Boolean(r[k]);
  const d = (k: string) => str(r[k]);
  const mine = n('review_count') - n('waiting_sp_count');
  const risk = monthAtRisk(r, t);
  const out: OverviewIssue[] = [];
  type Extra = { params?: OverviewIssue['params']; at_risk: AtRisk | null; amount: string | null; amount_partial?: boolean };
  const add = (code: OverviewIssue['code'], on: boolean, count: number, x: Extra) => {
    if (!on || count <= 0) return;
    const step = MONTH_TASKS[code].step;
    const due = x.at_risk?.due ?? null;
    const failed = code === 'send_failed';
    const severity = step === 'prepare' || step === 'send' ? severityAtRisk(x.at_risk, t.sendDay, t.today, t.soonDays, failed) : severityFromDue(due, t.today, t.soonDays, failed);
    out.push({ code, step, due, severity, count, params: x.params ?? {}, at_risk: x.at_risk, amount: x.amount, amount_partial: x.amount_partial ?? false });
  };
  const missing: MissingField[] = [
    ...(b('f_missing_data') ? ([b('miss_jmbg') && 'jmbg', b('miss_municipality') && 'municipality', b('miss_pdv_number') && 'pdv_number'].filter(Boolean) as MissingField[]) : []),
    ...(b('f_no_contact') ? (['contact'] as MissingField[]) : []),
  ];
  add('missing_statement', b('f_missing_statement'), 1, { ...risk, params: d('statement_was_expected') ? { expected: d('statement_was_expected')! } : {} });
  add('open_lines', mine > 0, mine, risk);
  add('missing_data', missing.length > 0, 1, { ...risk, params: { missing } });
  add('ready_to_send', b('f_ready_to_send'), 1, risk);
  add('send_failed', b('f_send_failed'), 1, risk);
  add('changed_after_send', b('changed_after_send'), 1, risk);
  const payDue = d('pay_due');
  add('obligations_due', n('due_n') > 0, n('due_n'), {
    params: { amount: String(r['due_amount'] ?? '0.00') }, amount: String(r['due_amount'] ?? '0.00'),
    at_risk: payDue ? { kind: PAY_KIND[String(r['pay_kind'])] ?? 'income_tax', due: payDue } : null,
  });
  const filed = (kind: AtRiskKind, dueKey: string, amountKey: string): Extra => {
    const due = d(dueKey);
    return { at_risk: due ? { kind, due } : null, amount: isPositive(r[amountKey]) ? String(r[amountKey]) : null };
  };
  add('tax_unfiled', b('f_tax_unfiled'), 1, filed('tax_return', 'tax_due', 'income_tax'));
  add('contributions_unfiled', b('f_contributions_unfiled'), 1, filed('contributions_return', 'contributions_due', 'contributions'));
  add('vat_unfiled', b('f_vat_unfiled'), 1, filed('vat_return', 'vat_due', 'vat'));
  add('over_limit', b('over_limit'), 1, { at_risk: null, amount: null });
  const order = (x: OverviewIssue) => x.due ?? '9999-12-31';
  return out.sort((x, y) => order(x).localeCompare(order(y)));
}

/**
 * The four steps of the month from the query's derived columns (business 28.3, 28.4). Priprema and Slanje are due on the
 * legal date they put at risk and late only after it (R-28.19, R-28.21): the query only knows the send day, so their
 * `yours`/`late` is settled here; `waiting`, `done` and `not_yet` stay as the query says.
 */
export function monthSteps(r: Raw, t: TaskTiming): OverviewRow['steps'] {
  const step = (key: string, due: string | null): MonthStepInfo => ({ state: r[`${key}_state`] as StepState, due, count: Number(r[`${key}_count`] ?? 0) });
  const risk = monthAtRisk(r, t).at_risk;
  const lateNow = risk.kind !== 'send_target' && daysBetween(t.today, risk.due) < 0;
  const settle = (s: MonthStepInfo, failed: boolean): MonthStepInfo =>
    s.state === 'yours' || s.state === 'late' ? { ...s, state: failed || lateNow ? 'late' : 'yours' } : s;
  return {
    prepare: settle(step('prep', risk.due), false), send: settle(step('send', risk.due), Boolean(r['f_send_failed'])),
    pay: step('pay', str(r['pay_due'])), file: step('file', str(r['file_due'])),
  };
}

export function toOverviewRow(r: Raw, t: TaskTiming): OverviewRaw {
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
    statements_through: str(r['statements_through']), statements_ok: Boolean(r['statements_ok']), statement_expected_until: str(r['statement_expected_until']), review_count: Number(r['review_count']),
    waiting_sp_count: Number(r['waiting_sp_count']), late_count: Number(r['late_count']), tax_filed: Boolean(r['tax_filed']), contributions_filed: Boolean(r['contributions_filed']), vat_filed: Boolean(r['vat_filed']),
    open_count: Number(r['open_count']), steps: monthSteps(r, t), issues: monthIssues(r, t),
    email_status: String(r['email_status']) as EmailStatus, email_sent_at: sent ? (sent instanceof Date ? sent.toISOString() : String(sent)) : null,
    changed_after_send: Boolean(r['changed_after_send']), state: r['state'] as OverviewRow['state'], readiness: r['readiness'] as Readiness, over_limit: Boolean(r['over_limit']),
    contact_email: str(r['contact_email']), second_email: str(r['second_email']), month_amount: String(r['month_amount']),
    bucket: r['bucket'] as OverviewRow['bucket'],
  };
}

@Injectable()
export class OverviewRepository {
  list(tx: Tx, p: OverviewParams, input: ListInput): Promise<ListOutput<OverviewRow>> {
    return queryList(tx, OVERVIEW_LIST, input, { select: SELECT, from: overviewFrom(p), mapRow: (r) => {
      const { contact_email: _a, second_email: _b, month_amount: _c, ...row } = toOverviewRow(r, p);
      return row;
    } });
  }

  async rows(tx: Tx, p: OverviewParams): Promise<OverviewRaw[]> {
    const r = await tx.execute(sql`SELECT ${SELECT} ${overviewFrom(p)} ORDER BY lower(o.name)`);
    return (r.rows as Raw[]).map((x) => toOverviewRow(x, p));
  }
}
