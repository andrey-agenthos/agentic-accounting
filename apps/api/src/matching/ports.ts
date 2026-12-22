import type { Tx } from '@sp/db';

/** Ports of the matching slice (tech spec 05 §5.5). The engine itself is `MATCHING_ENGINE` in the statements ports. */

export const AI_ASSIST = Symbol('AI_ASSIST');

/** The only data the AI sees (business 12.4.6): minimal fields, no account numbers, no tax ids, no private contacts. */
export type AiLine = { id: string; date: string; direction: 'IN' | 'OUT'; amount: string; currency: string; counterparty_name: string; description: string; reference: string };
export type AiInvoice = { id: string; number: string; customer_name: string; open_amount: string; currency: string; issue_date: string | null };
export type AiRequest = {
  lines: AiLine[];
  invoices: AiInvoice[];
  customers: { id: string; name: string }[];
  classes: string[];
};
export type AiResponse = { answers: unknown; tokensIn: number; tokensOut: number; costMicros: number };

/** Platform-paid AI is capped per firm over a rolling 24 hours (business 12.4.6, Q-MA-07); the engine enforces it from `match_ai_call`. */
export type AiLimits = { maxCallsPerFirmDay: number; maxCostMicrosPerFirmDay: number };

/**
 * Assistive layer (business 12.4.6): one batch per statement of the lines the deterministic pipeline could not
 * settle. It points at existing customers and invoices only. A throw or a timeout means "no AI for these lines"; the
 * engine never fails because of it. The MVP adapter calls the Anthropic API; a stub is bound until a key exists.
 */
export interface AiAssist {
  /** False for the adapter that does nothing; the engine then neither calls it nor marks lines `ai_unavailable`. */
  readonly enabled: boolean;
  readonly model: string;
  readonly limits?: AiLimits;
  suggest(request: AiRequest, options: { timeoutMs: number }): Promise<AiResponse>;
}

export type EffectScope = { firmId: string; spId: string; actorId: string | null };

/** What applying a line writes elsewhere (business 12.1.6). `false` means it could not be applied (the invoice is no longer open). */
export interface LineEffectsPort {
  apply(tx: Tx, scope: EffectScope, lineId: string, opts?: { recheckDuplicates?: boolean }): Promise<boolean>;
  reverse(tx: Tx, scope: EffectScope, lineId: string): Promise<void>;
}
