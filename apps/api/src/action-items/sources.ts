import { sql } from '@sp/db';
import type { ActionGroup, ActionItemRow, AtRisk, AtRiskKind, LineGroup, MonthTaskCode, OtherTaskCode, OverviewIssueCode, Permission, TaskParams, TaskSeverity } from '@sp/contracts';
import { LINE_GROUP_TYPES, MONTH_TASKS, OTHER_TASKS, groupOfStep, severityFromDue, taskTitleKey } from '@sp/contracts';
import type { ScopedContext } from '../platform/operations';
import type { EmailIntakeService } from '../email-intake/email-intake.service';
import type { TransactionsService } from '../statements/transactions.service';
import type { OverviewService } from '../obligations/overview.service';
import type { OverviewRaw } from '../obligations/overview.repository';
import { legalDues } from '../obligations/legal-dues';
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

/** What the sources need to date a task (business 28.3): today, the firm's send day of a period, how close to its due date a payment becomes a task. */
export type ActionContext = ScopedContext & {
  today: string; assignedTo: string | undefined; sendDayOf: (period: string) => string; soonDays: number;
  /** The overview rows of a month, read once per request: the month source and the progress line share them (business 28.13.6). */
  monthRows: (period: string) => Promise<OverviewRaw[]>;
};

export type SourceDeps = { transactions: TransactionsService; intake: EmailIntakeService; overview: OverviewService };

/** The SPs a member sees firm-wide: active and paused ones; an ACCOUNTANT only assigned ones (the overview's rule, business 6.2). */
const spScope = (ctx: ActionContext, alias = 'sp') => ctx.assignedTo
  ? sql`${sql.raw(alias)}.status IN ('ACTIVE','PAUSED') AND ${sql.raw(alias)}.id IN (SELECT sp_id FROM sp_assignment WHERE user_id = ${ctx.assignedTo})`
  : sql`${sql.raw(alias)}.status IN ('ACTIVE','PAUSED')`;

type TaskInput = {
  code: MonthTaskCode | OtherTaskCode;
  id: string;
  /** The deadline; the severity is derived from it and nothing else (tech 13.9). */
  due?: string | null;
  /** The operation failed: red regardless of the date. */
  failed?: boolean;
  sp_id?: string | null;
  sp_name?: string | null;
  count: number;
  at?: string | null;
  params?: TaskParams;
  link: ActionItemRow['link'];
  /** Overrides the group the step gives (lines, held mail, the firm address). */
  group?: ActionGroup;
  /** What the task puts at risk and how much (business 28.13, R-28.19, R-28.23). */
  at_risk?: AtRisk | null;
  amount?: string | null;
  amount_partial?: boolean;
  /** The tone the month computation already derived from the deadline (`severityAtRisk`): passed through, never chosen here. */
  derived?: TaskSeverity;
};

/** One row of "Čeka vas" from the catalog (business 28.5.2): the step, the group, the message keys and the severity all come from the code. */
const task = (ctx: Pick<ActionContext, 'today' | 'soonDays'>, i: TaskInput): ActionItemRow => {
  const step = i.code in MONTH_TASKS ? MONTH_TASKS[i.code as MonthTaskCode].step : OTHER_TASKS[i.code as OtherTaskCode].step;
  const due = i.due ?? null;
  return {
    id: i.id, source: i.id.split(':')[0] as string, code: i.code, group: i.group ?? (step ? groupOfStep(step) : 'email'), step, due,
    severity: i.derived ?? severityFromDue(due, ctx.today, ctx.soonDays, i.failed ?? false),
    sp_id: i.sp_id ?? null, sp_name: i.sp_name ?? null, title_key: taskTitleKey(i.code), title_params: { ...(i.params ?? {}), count: i.count }, count: i.count, at: i.at ?? null, link: i.link,
    at_risk: i.at_risk ?? null, amount: i.amount ?? null, amount_partial: i.amount_partial ?? false,
  };
};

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
      grouped.set(id, task(ctx, { code: `lines_${group}`, id, group, sp_id: l.sp_id, sp_name: l.sp_name, count: l.n, at: l.since, link: { to: '/attention', search: { tab: group, q: l.sp_name } } }));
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
    return (r.rows as { id: string; from_address: string; received_at: string }[]).map((m) => task(ctx, {
      code: 'email_held', id: `email_held:${m.id}`, group: 'email', count: 1, at: m.received_at, params: { from: m.from_address },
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
    return [task(ctx, { code: 'email_import', id: 'email_import:firm', group: 'account', count: 1, link: { to: '/settings/email-import', search: {} } })];
  },
});

/** The obligation kind as what a task puts at risk (R-28.19). */
const KIND_AT_RISK: Record<string, AtRiskKind> = { INCOME_TAX: 'income_tax', CONTRIBUTIONS: 'contributions', VAT: 'vat', SERVICE_FEE: 'fee' };
const LEGAL_KIND: Record<string, 'income_tax' | 'contributions' | 'vat' | undefined> = { INCOME_TAX: 'income_tax', CONTRIBUTIONS: 'contributions', VAT: 'vat' };

/** An obligations email that failed after its retries and has not been sent since (business 8.4). */
export const failedSendSource = (): ActionSource => ({
  key: 'send_failed',
  groups: ['send'],
  permission: 'email_run:send',
  async rows(ctx) {
    const r = await ctx.tx.execute(sql`
      SELECT e.sp_id::text AS sp_id, sp.name AS sp_name, e.period, max(e.updated_at)::text AS at,
        (SELECT coalesce(sum(o.amount - o.paid_amount), 0)::numeric(14,2)::text FROM obligation o
          WHERE o.sp_id = e.sp_id AND o.period = e.period AND o.kind IN ('INCOME_TAX','CONTRIBUTIONS','VAT') AND o.status IN ('OPEN','PAID_PARTLY')) AS amount,
        (SELECT array_agg(DISTINCT o.kind) FROM obligation o
          WHERE o.sp_id = e.sp_id AND o.period = e.period AND o.kind IN ('INCOME_TAX','CONTRIBUTIONS','VAT') AND o.status IN ('OPEN','PAID_PARTLY')) AS kinds
      FROM obligation_email e JOIN sp ON sp.id = e.sp_id
      WHERE e.status = 'FAILED' AND ${spScope(ctx)}
        AND NOT EXISTS (SELECT 1 FROM obligation_email x WHERE x.sp_id = e.sp_id AND x.period = e.period AND x.status IN ('SENT','QUEUED'))
      GROUP BY e.sp_id, sp.name, e.period ORDER BY e.period, sp.name`);
    return (r.rows as { sp_id: string; sp_name: string; period: string; at: string; amount: string; kinds: string[] | null }[]).map((m) => {
      // The legal date the unsent email puts at risk (R-28.19); the send day as a target when nothing unpaid is left.
      const dues = legalDues(m.period);
      const legal = (m.kinds ?? []).map((k) => LEGAL_KIND[k]).filter((k): k is keyof typeof dues => !!k);
      const atRisk: AtRisk = legal.map((kind) => ({ kind, due: dues[kind] })).sort((x, y) => x.due.localeCompare(y.due))[0] ?? { kind: 'send_target', due: ctx.sendDayOf(m.period) };
      return task(ctx, {
        code: 'send_failed', id: `send_failed:${m.sp_id}:${m.period}`, failed: true, due: atRisk.due, at_risk: atRisk, amount: Number(m.amount) > 0 ? m.amount : null,
        sp_id: m.sp_id, sp_name: m.sp_name, count: 1, at: m.at, params: { period: m.period },
        link: { to: '/attention', search: { tab: 'month', sp: m.sp_id, month: m.period, focus: 'send_failed' } },
      });
    });
  },
});

/**
 * Obligations unpaid and late or within `soonDays` of their due date (business 28.5, 15, 18 `obligation_due_soon` and
 * `obligation_late`), one row per SP, one task for both: the deadline says which it is. An obligation the entrepreneur was
 * notified of and that is further away is the `waiting` state of Uplata, not a task. The `obligation` table is the one the
 * overview counts and the panel pays (tech 13.8).
 */
export const dueObligationsSource = (): ActionSource => ({
  key: 'obligations_due',
  groups: ['deadlines'],
  permission: 'obligations:read',
  async rows(ctx) {
    const r = await ctx.tx.execute(sql`
      SELECT o.sp_id::text AS sp_id, sp.name AS sp_name, count(*)::int AS n, min(o.due_date)::text AS due, sum(o.amount - o.paid_amount)::numeric(14,2)::text AS amount,
        (array_agg(o.kind ORDER BY o.due_date, o.kind))[1] AS kind
      FROM obligation o JOIN sp ON sp.id = o.sp_id
      WHERE o.status IN ('OPEN','PAID_PARTLY') AND o.due_date <= (${ctx.today}::date + ${ctx.soonDays}::int) AND ${spScope(ctx)}
      GROUP BY o.sp_id, sp.name ORDER BY min(o.due_date), sp.name`);
    return (r.rows as { sp_id: string; sp_name: string; n: number; due: string; amount: string; kind: string }[]).map((m) => task(ctx, {
      code: 'obligations_due', id: `obligations_due:${m.sp_id}`, due: m.due, sp_id: m.sp_id, sp_name: m.sp_name, count: m.n, params: { amount: m.amount },
      at_risk: { kind: KIND_AT_RISK[m.kind] ?? 'income_tax', due: m.due }, amount: m.amount,
      link: { to: '/attention', search: { tab: 'month', sp: m.sp_id, focus: 'obligations_due' } },
    }));
  },
});

/**
 * The working month's tasks that belong to no other source (tech 13.8, 13.9): read from the overview's own query, so
 * "Čeka vas" and the panel cannot disagree. The working month is the previous one (business Q-AW-01). The tasks with their
 * own source (`obligations_due`, `send_failed`, `over_limit`) are not repeated here.
 */
export const MONTH_ITEM_CODES = [
  'missing_statement', 'open_lines', 'missing_data', 'ready_to_send', 'changed_after_send', 'tax_unfiled', 'contributions_unfiled', 'vat_unfiled',
] as const satisfies readonly OverviewIssueCode[];

export const monthSource = (deps: SourceDeps): ActionSource => ({
  key: 'month',
  groups: ['send', 'deadlines'],
  permission: 'overview:read',
  async rows(ctx) {
    const period = previousMonth(new Date(`${ctx.today}T12:00:00Z`));
    const sps = await ctx.monthRows(period);
    return sps.flatMap((sp) => sp.issues.flatMap((i) => {
      if (!(MONTH_ITEM_CODES as readonly string[]).includes(i.code)) return [];
      return [task(ctx, {
        code: i.code, id: `month:${i.code}:${sp.id}:${period}`, due: i.due, sp_id: sp.id, sp_name: sp.name, count: i.count, params: { ...i.params, period },
        at_risk: i.at_risk, amount: i.amount, amount_partial: i.amount_partial, derived: i.severity,
        link: { to: '/attention', search: { tab: 'month', sp: sp.id, month: period, focus: i.code } },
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
    return (r.rows as { sp_id: string; sp_name: string; since: string }[]).map((m) => task(ctx, {
      code: 'over_limit', id: `over_limit:${m.sp_id}`, sp_id: m.sp_id, sp_name: m.sp_name, count: 1, at: m.since,
      link: { to: '/attention', search: { tab: 'month', sp: m.sp_id, focus: 'over_limit' } },
    }));
  },
});

export const buildSources = (deps: SourceDeps): readonly ActionSource[] => [
  linesSource(deps), heldEmailSource(), emailImportSource(deps), failedSendSource(), dueObligationsSource(), overLimitSource(), monthSource(deps),
];
