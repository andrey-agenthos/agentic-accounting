import { sql } from '@sp/db';
import type { ActionGroup, ActionItemRow, ActionSeverity, LineGroup, OverviewIssueCode, Permission } from '@sp/contracts';
import { DUE_SOON_DAYS, LINE_GROUP_TYPES } from '@sp/contracts';
import type { ScopedContext } from '../platform/operations';
import type { EmailIntakeService } from '../email-intake/email-intake.service';
import type { TransactionsService } from '../statements/transactions.service';
import type { OverviewService } from '../obligations/overview.service';
import { previousMonth } from '../obligations/months';

/**
 * One kind of open work (tech 13.2). `rows` reads the source's own tables inside the caller's scoped transaction and
 * returns the rolled-up rows of every group the source feeds; the counts are the sum of `count` over them, so a
 * source can never disagree with its own rows. The registry checks `permission` before calling `rows`.
 */
export type ActionSource = {
  key: string;
  groups: readonly ActionGroup[];
  /** Who may resolve what the source reports; a member without it never sees the source. */
  permission: Permission;
  rows(ctx: ActionContext): Promise<ActionItemRow[]>;
};

export type ActionContext = ScopedContext & { today: string; assignedTo: string | undefined };

export type SourceDeps = { transactions: TransactionsService; intake: EmailIntakeService; overview: OverviewService };

/** The SPs a member sees firm-wide: active and paused ones; an ACCOUNTANT only assigned ones (the overview's rule, business 6.2). */
const spScope = (ctx: ActionContext, alias = 'sp') => ctx.assignedTo
  ? sql`${sql.raw(alias)}.status IN ('ACTIVE','PAUSED') AND ${sql.raw(alias)}.id IN (SELECT sp_id FROM sp_assignment WHERE user_id = ${ctx.assignedTo})`
  : sql`${sql.raw(alias)}.status IN ('ACTIVE','PAUSED')`;

const row = (r: Omit<ActionItemRow, 'title_params' | 'at' | 'sp_id' | 'sp_name'> & Partial<Pick<ActionItemRow, 'title_params' | 'at' | 'sp_id' | 'sp_name'>>): ActionItemRow => ({
  title_params: {}, at: null, sp_id: null, sp_name: null, ...r,
});

const LINE_SEVERITY: Record<LineGroup, ActionSeverity> = { confirm: 'warning', duplicates: 'info', missing: 'danger' };

/** Open statement lines the member has to answer (business 12.5), one row per entrepreneur and group. Lines forwarded to the SP are not here. */
export const linesSource = (deps: SourceDeps): ActionSource => ({
  key: 'lines',
  groups: ['confirm', 'duplicates', 'missing'],
  permission: 'review:read',
  async rows(ctx) {
    const lines = await deps.transactions.openLinesBySp(ctx);
    const grouped = new Map<string, ActionItemRow>();
    for (const l of lines) {
      const group = (Object.keys(LINE_GROUP_TYPES) as LineGroup[]).find((g) => (LINE_GROUP_TYPES[g] as readonly (string | null)[]).includes(l.review_type));
      if (!group) continue;
      const id = `lines:${group}:${l.sp_id}`;
      const prev = grouped.get(id);
      if (prev) { prev.count += l.n; prev.title_params = { count: prev.count }; prev.at = [prev.at, l.since].filter(Boolean).sort()[0] ?? null; continue; }
      grouped.set(id, row({
        id, source: 'lines', group, severity: LINE_SEVERITY[group], sp_id: l.sp_id, sp_name: l.sp_name, count: l.n, at: l.since,
        title_key: `attention.item.lines.${group}`, title_params: { count: l.n },
        link: { to: '/attention', search: { tab: group, q: l.sp_name } },
      }));
    }
    return [...grouped.values()];
  },
});

/** Mail waiting for a person to approve or decline (business 25.4): one row (one unit) per held message. */
export const heldEmailSource = (): ActionSource => ({
  key: 'email_held',
  groups: ['email'],
  permission: 'email_messages:decide',
  async rows(ctx) {
    const r = await ctx.tx.execute(sql`
      SELECT id::text AS id, from_address, received_at::text AS received_at FROM email_message
      WHERE status = 'HELD' AND (expires_at IS NULL OR expires_at > now()) ORDER BY received_at LIMIT 500`);
    return (r.rows as { id: string; from_address: string; received_at: string }[]).map((m) => row({
      id: `email_held:${m.id}`, source: 'email_held', group: 'email', severity: 'warning', count: 1, at: m.received_at,
      title_key: 'attention.item.email_held', title_params: { from: m.from_address },
      link: { to: '/attention', search: { tab: 'email', item: m.id } },
    }));
  },
});

/** The firm address is not ready to receive mail (business 25.9): replaces the banner on the overview. */
export const emailImportSource = (deps: SourceDeps): ActionSource => ({
  key: 'email_import',
  groups: ['account'],
  permission: 'email_intake:manage',
  async rows(ctx) {
    const intake = await deps.intake.get(ctx);
    if (intake.state !== 'NOT_READY') return [];
    return [row({ id: 'email_import:firm', source: 'email_import', group: 'account', severity: 'warning', count: 1, title_key: 'attention.item.email_import', link: { to: '/settings/email-import', search: {} } })];
  },
});

/** An obligations email that failed after its retries and has not been sent since (business 8.4). */
export const failedSendSource = (): ActionSource => ({
  key: 'send_failed',
  groups: ['send'],
  permission: 'email_run:send',
  async rows(ctx) {
    const r = await ctx.tx.execute(sql`
      SELECT e.sp_id::text AS sp_id, sp.name AS sp_name, e.period, max(e.updated_at)::text AS at
      FROM obligation_email e JOIN sp ON sp.id = e.sp_id
      WHERE e.status = 'FAILED' AND ${spScope(ctx)}
        AND NOT EXISTS (SELECT 1 FROM obligation_email x WHERE x.sp_id = e.sp_id AND x.period = e.period AND x.status IN ('SENT','QUEUED'))
      GROUP BY e.sp_id, sp.name, e.period ORDER BY e.period, sp.name`);
    return (r.rows as { sp_id: string; sp_name: string; period: string; at: string }[]).map((m) => row({
      id: `send_failed:${m.sp_id}:${m.period}`, source: 'send_failed', group: 'send', severity: 'danger', sp_id: m.sp_id, sp_name: m.sp_name, count: 1, at: m.at,
      title_key: 'attention.item.send_failed', title_params: { period: m.period },
      link: { to: '/monthly-obligations', search: {} },
    }));
  },
});

/**
 * Obligations unpaid and due within `DUE_SOON_DAYS` or already late (business 15, 18 `obligation_due_soon` and
 * `obligation_late`), one row per SP. The `obligation` table is the one the overview counts and the panel pays (tech 13.8).
 */
export { DUE_SOON_DAYS };
export const dueObligationsSource = (): ActionSource => ({
  key: 'obligations_due',
  groups: ['deadlines'],
  permission: 'obligations:read',
  async rows(ctx) {
    const r = await ctx.tx.execute(sql`
      SELECT o.sp_id::text AS sp_id, sp.name AS sp_name, count(*)::int AS n, min(o.due_date)::text AS due,
        bool_or(o.due_date < ${ctx.today}::date) AS late
      FROM obligation o JOIN sp ON sp.id = o.sp_id
      WHERE o.status IN ('OPEN','PAID_PARTLY') AND o.due_date <= (${ctx.today}::date + ${DUE_SOON_DAYS}::int) AND ${spScope(ctx)}
      GROUP BY o.sp_id, sp.name ORDER BY min(o.due_date), sp.name`);
    return (r.rows as { sp_id: string; sp_name: string; n: number; due: string; late: boolean }[]).map((m) => row({
      id: `obligations_due:${m.sp_id}`, source: 'obligations_due', group: 'deadlines', severity: m.late ? 'danger' : 'warning', sp_id: m.sp_id, sp_name: m.sp_name, count: m.n, at: m.due,
      title_key: m.late ? 'attention.item.obligations_late' : 'attention.item.obligations_due', title_params: { count: m.n },
      link: { to: '/attention', search: { tab: 'deadlines', sp: m.sp_id } },
    }));
  },
});

/**
 * The working month's checks that belong to no other source (tech 13.8): read from the overview's own query, so
 * "Čeka vas" and the overview cannot disagree. The working month is the previous one (business Q-AW-01).
 */
const MONTH_ITEMS = {
  // What stops the month's send lives in Slanje: the Izvodi tab lists statement lines only (business 6.3.2).
  missing_statement: { group: 'send', search: { tab: 'send', task: 'statement.upload' } },
  missing_data: { group: 'send', search: { tab: 'send', task: 'sp.edit' } },
  no_contact: { group: 'send', search: { tab: 'send', task: 'sp.edit' } },
  tax_unfiled: { group: 'deadlines', search: { tab: 'deadlines' } },
  contributions_unfiled: { group: 'deadlines', search: { tab: 'deadlines' } },
  vat_unfiled: { group: 'deadlines', search: { tab: 'deadlines' } },
} as const satisfies Partial<Record<OverviewIssueCode, { group: ActionGroup; search: Record<string, string> }>>;
export const MONTH_ITEM_CODES = Object.keys(MONTH_ITEMS) as (keyof typeof MONTH_ITEMS)[];

export const monthSource = (deps: SourceDeps): ActionSource => ({
  key: 'month',
  groups: ['send', 'deadlines'],
  permission: 'overview:read',
  async rows(ctx) {
    const period = previousMonth(new Date(`${ctx.today}T12:00:00Z`));
    const sps = await deps.overview.rows(ctx, period);
    return sps.flatMap((sp) => sp.issues.flatMap((i) => {
      const def = (MONTH_ITEMS as Partial<Record<OverviewIssueCode, (typeof MONTH_ITEMS)[keyof typeof MONTH_ITEMS]>>)[i.code];
      if (!def) return [];
      return [row({
        id: `month:${i.code}:${sp.id}:${period}`, source: 'month', group: def.group, severity: i.severity, sp_id: sp.id, sp_name: sp.name, count: i.count,
        title_key: `attention.item.month.${i.code}`, title_params: { period },
        link: { to: '/attention', search: { ...def.search, sp: sp.id, month: period } },
      })];
    }));
  },
});

/** An SP over the small-business limit (business 22): the firm has to talk to them. One row per SP. */
export const overLimitSource = (): ActionSource => ({
  key: 'over_limit',
  groups: ['limit'],
  permission: 'sps:read',
  async rows(ctx) {
    const r = await ctx.tx.execute(sql`
      SELECT sp.id::text AS sp_id, sp.name AS sp_name, sp.over_limit_since::text AS since FROM sp
      WHERE sp.over_limit_since IS NOT NULL AND ${spScope(ctx)} ORDER BY sp.over_limit_since, sp.name`);
    return (r.rows as { sp_id: string; sp_name: string; since: string }[]).map((m) => row({
      id: `over_limit:${m.sp_id}`, source: 'over_limit', group: 'limit', severity: 'danger', sp_id: m.sp_id, sp_name: m.sp_name, count: 1, at: m.since,
      title_key: 'attention.item.over_limit', link: { to: '/attention', search: { tab: 'limit', sp: m.sp_id } },
    }));
  },
});

/** `matching.out.unpaid_doc_alert_days` (business 12.3.3, seed 15). It becomes a setting when the settings slice has it. */
export const UNPAID_SUPPLIER_DAYS = 15;

/**
 * "Neplaćena ulazna faktura" (business 12.3.3, 26.7): supplier invoices with something left to pay
 * `UNPAID_SUPPLIER_DAYS` after their due date (or their date, without one). One row per SP, linking to its payables book.
 */
export const unpaidSupplierInvoicesSource = (): ActionSource => ({
  key: 'supplier_unpaid',
  groups: ['deadlines'],
  permission: 'taxes:read',
  async rows(ctx) {
    const r = await ctx.tx.execute(sql`
      SELECT q.sp_id::text AS sp_id, sp.name AS sp_name, count(*)::int AS n, min(q.due)::text AS due
      FROM (
        SELECT si.sp_id, coalesce(si.due_date, si.invoice_date) AS due
        FROM supplier_invoice si LEFT JOIN expense e ON e.supplier_invoice_id = si.id AND e.status = 'ACTIVE'
        GROUP BY si.id
        HAVING si.total - coalesce(sum(e.amount_bam), 0) > 0
          AND coalesce(si.due_date, si.invoice_date) + ${UNPAID_SUPPLIER_DAYS}::int < ${ctx.today}::date
      ) q JOIN sp ON sp.id = q.sp_id
      WHERE ${spScope(ctx)}
      GROUP BY q.sp_id, sp.name ORDER BY min(q.due), sp.name`);
    return (r.rows as { sp_id: string; sp_name: string; n: number; due: string }[]).map((m) => row({
      id: `supplier_unpaid:${m.sp_id}`, source: 'supplier_unpaid', group: 'deadlines', severity: 'warning', sp_id: m.sp_id, sp_name: m.sp_name, count: m.n, at: m.due,
      title_key: 'attention.item.supplier_unpaid', title_params: { count: m.n },
      link: { to: `/sp/${m.sp_id}/receivables-book`, search: { tab: 'payables' } },
    }));
  },
});

export const buildSources = (deps: SourceDeps): readonly ActionSource[] => [
  linesSource(deps), heldEmailSource(), emailImportSource(deps), failedSendSource(), dueObligationsSource(), overLimitSource(), monthSource(deps),
  unpaidSupplierInvoicesSource(),
];
