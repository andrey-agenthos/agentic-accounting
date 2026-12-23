import { z } from 'zod';
import { defineOperation } from './operation';
import type { ReviewType } from './statements';
import { AtRiskSchema, TASK_STEPS, TaskParamsSchema, type TaskStep } from './month-tasks';

/**
 * "Čeka vas" (business 6.3, tech 13): everything that needs a person to do something. An action item is a state of
 * existing data, computed on read and never stored, so it disappears when its cause does.
 */
export const ACTION_GROUPS = ['confirm', 'duplicates', 'missing', 'email', 'send', 'deadlines', 'limit', 'account'] as const;
export type ActionGroup = (typeof ACTION_GROUPS)[number];
export const ACTION_SEVERITIES = ['danger', 'warning', 'info'] as const;
export type ActionSeverity = (typeof ACTION_SEVERITIES)[number];

/** Unpaid obligations due within this many days (or already late) are in "Čeka vas" (business 15, 28): the seed of `notify.due_days_before`. */
export { DEFAULT_DUE_SOON_DAYS as DUE_SOON_DAYS } from './month-tasks';

/**
 * The group a step's tasks sit in, for old links and the summary (business 28.8): Priprema and Slanje are `send`, Uplata and
 * Prijava `deadlines`. All of them are the "Mjesec" tab.
 */
export const groupOfStep = (step: TaskStep): ActionGroup => (step === 'prepare' || step === 'send' ? 'send' : step === 'limit' ? 'limit' : 'deadlines');

/** The groups made of open statement lines, and the review types each one covers (business 12.5.2). */
export const LINE_GROUP_TYPES = {
  confirm: ['IN_MATCH', 'IN_UNKNOWN', 'IN_DIFF', 'OUT_CATEGORY', 'OUT_OBLIGATION', 'OUT_OBLIGATION_DIFF', 'OUT_DOCUMENT'],
  duplicates: ['OUT_DUPLICATE'],
  missing: ['STMT_GAP', 'RATE_MISSING'],
} as const satisfies Record<string, readonly ReviewType[]>;
export type LineGroup = keyof typeof LINE_GROUP_TYPES;
export const LINE_GROUPS = Object.keys(LINE_GROUP_TYPES) as LineGroup[];

/** Where an item is fixed: a route of the web app and its search. The screen types it; the API only names it. */
export const ActionLinkSchema = z.object({ to: z.string(), search: z.record(z.string(), z.string()).default({}) });

export const ActionItemRowSchema = z.object({
  /** Deterministic (`source:sp:period`), so it is stable across refetches. */
  id: z.string(),
  source: z.string(),
  /** The task (business 28.5.2): its sentence is `task.<code>.title`, its button `task.<code>.action`, in the list and the panel. */
  code: z.string(),
  group: z.enum(ACTION_GROUPS),
  /** The step of the month the task belongs to; null for held mail and the firm address. */
  step: z.enum(TASK_STEPS).nullable(),
  /** The deadline (a date); null when there is none. Urgency is this date (R-28.1). */
  due: z.string().nullable(),
  /** Derived from `due` by `severityFromDue`; never set by hand (tech 13.9). */
  severity: z.enum(ACTION_SEVERITIES),
  sp_id: z.string().nullable(),
  sp_name: z.string().nullable(),
  /** The message key (`task.<code>.title`) and its params; never a rendered sentence. */
  title_key: z.string(),
  title_params: TaskParamsSchema,
  /** Units behind the sentence (lines, emails, obligations): a figure for it. Badges count rows, except in "Stavke". */
  count: z.number().int(),
  /** Since when it is open (a date). */
  at: z.string().nullable(),
  link: ActionLinkSchema,
  /** The legal date the task puts at risk (R-28.19): the "Rok" cell names it. Null for tasks outside the month. */
  at_risk: AtRiskSchema.nullable().default(null),
  /** "Iznos" (R-28.23): the unpaid sum at risk, a decimal string; null when none. */
  amount: z.string().nullable().default(null),
  /** Only the known part of the sum (income tax not computable yet): shown with "+". */
  amount_partial: z.boolean().default(false),
});
export type ActionItemRow = z.infer<typeof ActionItemRowSchema>;

export const ActionItemsSummarySchema = z.object({
  /** Only the groups the caller may resolve and that have at least one task. `count` is rows (tasks); in the line groups a row is a line (business 28.6). */
  groups: z.array(z.object({ group: z.enum(ACTION_GROUPS), count: z.number().int(), severity: z.enum(ACTION_SEVERITIES), /** Of `count`, the tasks that only point at work another tab lists line by line (`open_lines`): kept in the tab badge, left out of `total` and the menu badge (business 28.11). */ also_listed: z.number().int() })),
  /** Work to do, each thing once: the groups' `count` minus `also_listed`. */
  total: z.number().int(),
  /** Lines forwarded to the entrepreneur: waiting on someone else, outside `total` (business 6.3.1). */
  waiting_others: z.number().int(),
  /**
   * The working month's progress (business 28.13.6, R-28.28): active entrepreneurs by bucket, adding up to `total`; null
   * for a member who cannot read the overview. `ready_only` are the SPs folded into the one notice line (R-28.25): they
   * count as one in `groups` and `total` (R-28.26).
   */
  month: z.object({
    period: z.string(),
    total: z.number().int(),
    buckets: z.object({ done: z.number().int(), ready: z.number().int(), waiting_statement: z.number().int(), waiting_sp: z.number().int(), yours: z.number().int() }),
    ready_only: z.number().int(),
    /** Of `waiting_sp`, the notified entrepreneurs whose payment is not due yet: the rows of "Čeka preduzetnika" → "Uplate" (business R-30.14, R-30.16). */
    waiting_payments: z.number().int(),
  }).nullable().default(null),
});
export type ActionItemsSummary = z.infer<typeof ActionItemsSummarySchema>;

export const ActionItemsListInputSchema = z.object({ group: z.enum(ACTION_GROUPS).optional() });
export type ActionItemsListInput = z.infer<typeof ActionItemsListInputSchema>;

export const actionItemsSummary = defineOperation({
  name: 'action_items.summary', method: 'GET', path: '/firm/action-items/summary', scope: 'firm', permission: 'review:read',
  output: ActionItemsSummarySchema, read: true, errors: ['FORBIDDEN'],
});
export const actionItemsList = defineOperation({
  name: 'action_items.list', method: 'POST', path: '/firm/action-items/query', scope: 'firm', permission: 'review:read',
  body: ActionItemsListInputSchema, output: z.object({ items: z.array(ActionItemRowSchema) }), read: true, errors: ['FORBIDDEN'],
});
