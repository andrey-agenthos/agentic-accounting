import { z } from 'zod';
import { IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';
import { ClassSchema, REVIEW_TYPES, TransactionRowSchema } from './statements';

/** Matching: the review queue beyond a single decision, and the learned rules (business 12.4, 12.5; tech spec 05 §5.5). */

export const REVIEW_BULK_MAX = 500;

/** "Moji upiti": the questions forwarded to the SP user. Same row shape as the accountant's queue, own items only. */
export const reviewMine = defineOperation({
  name: 'review.mine', method: 'POST', path: '/sp/:spId/review/mine/query', scope: 'sp', permission: 'review:answer',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(TransactionRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'],
});

export const ReviewSummarySchema = z.object({
  total: z.number().int(),
  /** Items an accountant can accept in one go ("Prihvati sve predložene", band HIGH). */
  acceptable: z.number().int(),
  asked_sp: z.number().int(),
  by_type: z.partialRecord(z.enum(REVIEW_TYPES), z.number().int()),
});
export type ReviewSummary = z.infer<typeof ReviewSummarySchema>;
/** The badge on the "Za potvrdu" tab. An SP user sees the count of their own questions. */
export const reviewSummary = defineOperation({
  name: 'review.summary', method: 'GET', path: '/sp/:spId/review/summary', scope: 'sp', permission: 'review:answer',
  params: SpParamsSchema, output: ReviewSummarySchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'],
});

export const BulkIdsSchema = z.object({ ids: z.array(IdSchema).min(1).max(REVIEW_BULK_MAX) });
export const BulkResultSchema = z.object({ done: z.number().int(), skipped: z.number().int() });
/** "Prihvati sve predložene (N)": accepts the HIGH suggestion of each item; anything else in the list is skipped. */
export const reviewAcceptAll = defineOperation({
  name: 'review.accept_all', method: 'POST', path: '/sp/:spId/review/accept-all', scope: 'sp', permission: 'review:decide',
  params: SpParamsSchema, body: BulkIdsSchema, output: BulkResultSchema, read: false,
  errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'], events: ['transaction.decided'],
});
/** "Pitaj preduzetnika": forwards items to the SP user, who then sees and answers them (business 12.5.1, Q-T-01). */
export const reviewAskSp = defineOperation({
  name: 'review.ask_sp', method: 'POST', path: '/sp/:spId/review/ask-sp', scope: 'sp', permission: 'review:decide',
  params: SpParamsSchema, body: BulkIdsSchema.extend({ ask: z.boolean().default(true) }), output: BulkResultSchema, read: false,
  errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'], events: ['transaction.asked'],
});

/* ---------------- rules ("Pravila") ---------------- */

export const RULE_STATUSES = ['TRUSTED', 'SUGGEST', 'DISABLED'] as const;
export const RULE_KEY_TYPES = ['ACCOUNT', 'NAME_KEY'] as const;

export const RuleRowSchema = z.object({
  id: IdSchema,
  direction: z.enum(['IN', 'OUT']),
  key_type: z.enum(RULE_KEY_TYPES),
  key: z.string(),
  outcome_class: ClassSchema,
  customer_id: IdSchema.nullable(),
  customer_name: z.string().nullable(),
  /** The category an `EXPENSE` rule files under (uuid or system code). */
  category_id: z.string().nullable(),
  status: z.enum(RULE_STATUSES),
  /** A payer mapped to several customers; ignored as evidence. */
  shared: z.boolean(),
  hits: z.number().int(),
  confirmations: z.number().int(),
  reversals: z.number().int(),
  last_hit_at: z.string().nullable(),
  /** `member` or `sp_user`: "Naučio preduzetnik" when an SP user taught it and no accountant confirmed it yet. */
  created_by_actor_type: z.enum(['member', 'sp_user']),
  taught_by_sp_user: z.boolean(),
  amount_min: MoneyStringSchema.nullable(),
  amount_max: MoneyStringSchema.nullable(),
  created_at: z.string(),
  version: z.number().int(),
});
export type RuleRow = z.infer<typeof RuleRowSchema>;

export const RULE_LIST_FIELDS = {
  key: { type: 'text', sortable: true, filterable: true },
  direction: { type: 'enum', sortable: true, filterable: true },
  outcome_class: { type: 'enum', sortable: true, filterable: true },
  status: { type: 'enum', sortable: true, filterable: true },
  hits: { type: 'number', sortable: true, filterable: true },
  last_hit_at: { type: 'date', sortable: true, filterable: true },
  created_at: { type: 'date', sortable: true, filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

const RuleParamsSchema = SpParamsSchema.extend({ id: IdSchema });

export const rulesList = defineOperation({
  name: 'rules.list', method: 'POST', path: '/sp/:spId/rules/query', scope: 'sp', permission: 'review:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(RuleRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const RuleUpdateSchema = z.object({
  expected_version: z.number().int().min(1),
  status: z.enum(RULE_STATUSES).optional(),
  outcome_class: ClassSchema.optional(),
  customer_id: IdSchema.nullable().optional(),
});
/** Edit the outcome or disable. Past decisions never change; pending lines are matched again. */
export const rulesUpdate = defineOperation({
  name: 'rules.update', method: 'PATCH', path: '/sp/:spId/rules/:id', scope: 'sp', permission: 'review:decide',
  params: RuleParamsSchema, body: RuleUpdateSchema, output: RuleRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['rule.updated'],
});
/** An accountant confirms a rule an SP user taught: it becomes TRUSTED and counts as a member decision (Q-T-02). */
export const rulesConfirm = defineOperation({
  name: 'rules.confirm', method: 'POST', path: '/sp/:spId/rules/:id/confirm', scope: 'sp', permission: 'review:decide',
  params: RuleParamsSchema, output: RuleRowSchema, read: false, errors: ['NOT_FOUND', 'FORBIDDEN'], events: ['rule.updated'],
});
export const rulesDelete = defineOperation({
  name: 'rules.delete', method: 'DELETE', path: '/sp/:spId/rules/:id', scope: 'sp', permission: 'review:decide',
  params: RuleParamsSchema, output: z.object({ ok: z.literal(true) }), read: false, errors: ['NOT_FOUND', 'FORBIDDEN'], events: ['rule.deleted'],
});
