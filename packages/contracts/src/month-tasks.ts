import { z } from 'zod';

/**
 * The month has four steps and every task belongs to one of them (business 28.3). `limit` is a task outside the month:
 * it has no deadline and shows under the tracker as a notice.
 */
export const MONTH_STEPS = ['prepare', 'send', 'pay', 'file'] as const;
export type MonthStep = (typeof MONTH_STEPS)[number];
export const TASK_STEPS = [...MONTH_STEPS, 'limit'] as const;
export type TaskStep = (typeof TASK_STEPS)[number];

/** Whose move it is and whether it is late (business 28.4). */
export const STEP_STATES = ['done', 'yours', 'late', 'waiting', 'not_yet'] as const;
export type StepState = (typeof STEP_STATES)[number];

export const MonthStepSchema = z.object({
  state: z.enum(STEP_STATES),
  /** The step's deadline (a date), or null when it has none. */
  due: z.string().nullable(),
  /** Open tasks of the step (rows, not units). */
  count: z.number().int(),
});
export type MonthStepInfo = z.infer<typeof MonthStepSchema>;
export const MonthStepsSchema = z.object({ prepare: MonthStepSchema, send: MonthStepSchema, pay: MonthStepSchema, file: MonthStepSchema });
export type MonthSteps = z.infer<typeof MonthStepsSchema>;

/**
 * How a task's deadline is found (business 28.5.2, 28.13.3): `legal_at_risk` is the earliest legal due date among the month's
 * unpaid obligations (the send day as a target when none is unpaid, R-28.19); `earliest_due` the earliest unpaid `due_date`;
 * `return_due` the return's due date; `none` no deadline.
 */
export const DUE_RULES = ['legal_at_risk', 'earliest_due', 'return_due', 'none'] as const;
export type DueRule = (typeof DUE_RULES)[number];

/**
 * The only list of month tasks (business 28.5.2): `code → step and deadline rule`. The sentence is the message
 * `task.<code>.title` and the button `task.<code>.action`, the same in the list and the panel. Adding a task means
 * adding a row here and the two messages.
 */
export const MONTH_TASKS = {
  missing_statement: { step: 'prepare', due: 'legal_at_risk' },
  open_lines: { step: 'prepare', due: 'legal_at_risk' },
  missing_data: { step: 'prepare', due: 'legal_at_risk' },
  ready_to_send: { step: 'send', due: 'legal_at_risk' },
  send_failed: { step: 'send', due: 'legal_at_risk' },
  changed_after_send: { step: 'send', due: 'legal_at_risk' },
  obligations_due: { step: 'pay', due: 'earliest_due' },
  tax_unfiled: { step: 'file', due: 'return_due' },
  contributions_unfiled: { step: 'file', due: 'return_due' },
  vat_unfiled: { step: 'file', due: 'return_due' },
  over_limit: { step: 'limit', due: 'none' },
} as const satisfies Record<string, { step: TaskStep; due: DueRule }>;
export type MonthTaskCode = keyof typeof MONTH_TASKS;
export const MONTH_TASK_CODES = Object.keys(MONTH_TASKS) as MonthTaskCode[];

/** Tasks of "Čeka vas" outside the month (statement lines, held mail, the firm address): they have their own tabs or place. */
export const OTHER_TASKS = {
  lines_confirm: { step: 'prepare' },
  lines_duplicates: { step: 'prepare' },
  lines_missing: { step: 'prepare' },
  email_held: { step: null },
  email_import: { step: null },
} as const satisfies Record<string, { step: TaskStep | null }>;
export type OtherTaskCode = keyof typeof OTHER_TASKS;
export type TaskCode = MonthTaskCode | OtherTaskCode;

export const isMonthTask = (code: string): code is MonthTaskCode => code in MONTH_TASKS;

/** Message keys of a task: the sentence and the button label, one pair for the list and the panel. */
export const taskTitleKey = (code: TaskCode): `task.${TaskCode}.title` => `task.${code}.title`;
export const taskActionKey = (code: TaskCode): `task.${TaskCode}.action` => `task.${code}.action`;

/** What the task's sentence needs besides its count: the missing fields, the month, a sum of money. */
export const TaskParamsSchema = z.record(z.string(), z.union([z.string(), z.number(), z.array(z.string())])).default({});
export type TaskParams = z.infer<typeof TaskParamsSchema>;

/** The SP data that keeps the slips and forms from being made, or the email from being sent (the `missing` of `missing_data`). */
export const MISSING_FIELDS = ['jmbg', 'municipality', 'pdv_number', 'contact'] as const;
export type MissingField = (typeof MISSING_FIELDS)[number];

/** `notify.email_run_reminder_day` and `notify.due_days_before` (business 18, seeds 5 and [5, 2, 0]): their first values until the settings slice has them. The send day is a target, not a deadline (R-28.20). */
export const DEFAULT_SEND_DAY = 5;
export const DEFAULT_DUE_SOON_DAYS = 5;
/** `notify.stmt_missing_day` (business 18, seed 5): the last day a statement expected by email may still be on its way (business 30.4, R-30.8). */
export const DEFAULT_STMT_MISSING_DAY = 5;

export const TASK_SEVERITIES = ['danger', 'warning', 'info'] as const;
export type TaskSeverity = (typeof TASK_SEVERITIES)[number];

const dayNumber = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
/** Whole days from `a` to `b` (both `YYYY-MM-DD`); negative when `b` is before `a`. */
export const daysBetween = (a: string, b: string): number => dayNumber(b) - dayNumber(a);

/**
 * The one place severity comes from (tech 13.9): `danger` past the deadline or when the operation failed, `warning`
 * within `soonDays` of it, `info` otherwise (also with no deadline). No source sets a severity by hand.
 */
export function severityFromDue(due: string | null, today: string, soonDays: number, failed = false): TaskSeverity {
  if (failed) return 'danger';
  if (!due) return 'info';
  const left = daysBetween(today, due);
  return left < 0 ? 'danger' : left <= soonDays ? 'warning' : 'info';
}

/** The send day of a month: `notify.email_run_reminder_day` of the month after `period` (`YYYY-MM`). */
export function sendDayOf(period: string, day: number): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * What a task puts at risk (business 28.13.3, R-28.19): the legal due date of a payment or a return, or, when the month owes
 * nothing unpaid, the firm's send day as a target (`send_target`, never red). Each kind has a short name for the "Rok" cell.
 */
export const AT_RISK_KINDS = ['income_tax', 'contributions', 'vat', 'fee', 'tax_return', 'contributions_return', 'vat_return', 'send_target'] as const;
export type AtRiskKind = (typeof AT_RISK_KINDS)[number];
export const AtRiskSchema = z.object({ kind: z.enum(AT_RISK_KINDS), due: z.string() });
export type AtRisk = z.infer<typeof AtRiskSchema>;

/**
 * The tone of a Priprema or Slanje task (business 28.13.3, R-28.21): plain until the send day has passed or the deadline is
 * within `soonDays`, whichever comes first; amber from then; red only after a legal deadline (a send target is never red)
 * or when the operation failed.
 */
export function severityAtRisk(atRisk: AtRisk | null, sendDay: string, today: string, soonDays: number, failed = false): TaskSeverity {
  if (failed) return 'danger';
  if (!atRisk) return today > sendDay ? 'warning' : 'info';
  const left = daysBetween(today, atRisk.due);
  if (left < 0 && atRisk.kind !== 'send_target') return 'danger';
  return today > sendDay || left <= soonDays ? 'warning' : 'info';
}

/**
 * Where an active entrepreneur stands in the working month (business 28.13.6, R-28.28): exclusive, so the buckets add up
 * to the number of active entrepreneurs. Only `yours` needs the member's thought; `waiting_statement` is a statement on its
 * way by email (business 30.4).
 */
export const MONTH_BUCKETS = ['done', 'ready', 'waiting_statement', 'waiting_sp', 'yours'] as const;
export type MonthBucket = (typeof MONTH_BUCKETS)[number];

/** The first step of the month that is not done and not "not yet": the one the single pill and its tone are about (business 28.4 R-28.6). */
export function firstOpenStep(steps: MonthSteps): MonthStep | null {
  return MONTH_STEPS.find((s) => steps[s].state !== 'done' && steps[s].state !== 'not_yet') ?? null;
}
