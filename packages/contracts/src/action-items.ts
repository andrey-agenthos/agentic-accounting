import { z } from 'zod';
import { defineOperation } from './operation';
import type { ReviewType } from './statements';

/**
 * "Čeka vas" (business 6.3, tech 13): everything that needs a person to do something. An action item is a state of
 * existing data, computed on read and never stored, so it disappears when its cause does.
 */
export const ACTION_GROUPS = ['confirm', 'duplicates', 'missing', 'email', 'send', 'deadlines', 'limit', 'account'] as const;
export type ActionGroup = (typeof ACTION_GROUPS)[number];
export const ACTION_SEVERITIES = ['danger', 'warning', 'info'] as const;
export type ActionSeverity = (typeof ACTION_SEVERITIES)[number];

/** Unpaid obligations due within this many days (or already late) are in "Čeka vas" (business 15). */
export const DUE_SOON_DAYS = 5;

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
  group: z.enum(ACTION_GROUPS),
  severity: z.enum(ACTION_SEVERITIES),
  sp_id: z.string().nullable(),
  sp_name: z.string().nullable(),
  /** A message key (`attention.item.<source>`) and its params; never a rendered sentence. */
  title_key: z.string(),
  title_params: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
  /** Units of work this row stands for (lines, emails, obligations). */
  count: z.number().int(),
  /** Since when it is open, or when it is due (a date). */
  at: z.string().nullable(),
  link: ActionLinkSchema,
});
export type ActionItemRow = z.infer<typeof ActionItemRowSchema>;

export const ActionItemsSummarySchema = z.object({
  /** Only the groups the caller may resolve and that have at least one unit. */
  groups: z.array(z.object({ group: z.enum(ACTION_GROUPS), count: z.number().int(), severity: z.enum(ACTION_SEVERITIES) })),
  total: z.number().int(),
  /** Lines forwarded to the entrepreneur: waiting on someone else, outside `total` (business 6.3.1). */
  waiting_others: z.number().int(),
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
