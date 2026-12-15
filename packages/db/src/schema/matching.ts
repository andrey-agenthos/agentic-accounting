import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { statementLine } from './statements';
import { sp } from './tenancy';

/**
 * Matching slice (business 12). SP-owned tables (tech spec 03 §3.1): `firm_id`, `sp_id`, composite FK to `sp(id, firm_id)`,
 * forced RLS (migration `matching`). Rules and line state stay in `statements.ts`, where the lines live.
 */

/**
 * What applying a line changed (business 12.1.3 `effects[]`, 12.1.6). One row per created or changed entity, so undo
 * reverses exactly these and a re-run never creates a second one (unique per line, kind and entity).
 */
export const matchEffect = pgTable(
  'match_effect',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    lineId: uuid('line_id').notNull().references(() => statementLine.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** Id of the entity: an `invoice_payment` today; income book entries and expenses arrive with their slices. */
    entityId: uuid('entity_id').notNull(),
    /** The invoice (or other owner) whose status the effect recomputed. */
    targetId: uuid('target_id'),
    amount: numeric('amount', { precision: 14, scale: 2 }),
    /** What undo needs to put back (an obligation payment: the claimed manual payment and the overview row before the line). */
    details: jsonb('details').notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('match_effect_uq').on(t.lineId, t.kind, t.entityId),
    index('match_effect_line_idx').on(t.lineId),
    check('match_effect_kind_chk', sql`kind IN ('INVOICE_PAYMENT','INCOME_REFUND','OBLIGATION_PAYMENT','OBLIGATION_CLAIM','EXPENSE')`),
  ],
);

/** One AI call, logged with tokens and cost per firm for monitoring (business 12.4.6, Q-MA-07). The payload is never stored. */
export const matchAiCall = pgTable(
  'match_ai_call',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    model: text('model').notNull(),
    lineCount: integer('line_count').notNull(),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    /** Micro-dollars. */
    costMicros: integer('cost_micros').notNull().default(0),
    outcome: text('outcome').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('match_ai_call_firm_idx').on(t.firmId, t.createdAt),
    check('match_ai_call_outcome_chk', sql`outcome IN ('OK','INVALID','ERROR','TIMEOUT')`),
  ],
);
