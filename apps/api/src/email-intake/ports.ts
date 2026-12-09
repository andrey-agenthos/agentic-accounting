/**
 * The firm's mailbox on the provider side (tech spec 12.2): VorxOS keeps a client group with one inbox per firm. Until its R25
 * release A exists the fake adapter says yes, so the screens and the owner's flow can be built and tested. The VorxOS adapter
 * replaces it by binding another class to the token (and moves the calls into the `vorxos-sync` job, tech 12.2).
 *
 * What VorxOS must offer for the real adapter (tech 12.6, V-2 and V-4): `decide` is "release this held message" (approve) or
 * "delete its files" (decline), callable with the integrator API key; `syncSender` is the sender rule on the group inbox
 * (V-3, V-9); the webhook events `EMAIL_HELD|IMPORTED|REJECTED|DISCARDED` carry the shape of `email-events.ts`.
 */
export const EMAIL_INTAKE_PROVIDER = Symbol('EMAIL_INTAKE_PROVIDER');

export type ProvisionResult = { ok: true } | { ok: false; error: string };

export type SenderRule = { kind: 'EMAIL' | 'DOMAIN' | 'BLOCK'; value: string; spId: string | null };

export interface EmailIntakeProvider {
  /** Makes the address receive mail for the firm. Idempotent on the firm id. */
  provision(input: { firmId: string; address: string }): Promise<ProvisionResult>;
  /** A person's decision on a held message: approve imports it (once), decline deletes its files. Idempotent on the message id. */
  decide(input: { firmId: string; vorxosMessageId: string; decision: 'APPROVE' | 'DECLINE' }): Promise<ProvisionResult>;
  /** The copy of a sender rule VorxOS keeps (the app is the source of truth). Best effort: a failure never blocks the user. */
  syncSender(input: { firmId: string; action: 'ADD' | 'REMOVE'; rule: SenderRule }): Promise<ProvisionResult>;
}

export class FakeEmailIntakeProvider implements EmailIntakeProvider {
  /** Tests flip it to see the failed state. */
  failWith: string | null = null;
  /** Tests flip it to see a decision the provider refuses. */
  failDecisionWith: string | null = null;
  readonly decisions: { vorxosMessageId: string; decision: 'APPROVE' | 'DECLINE' }[] = [];
  private readonly rules = new Map<string, SenderRule[]>();

  async provision(): Promise<ProvisionResult> {
    return this.failWith ? { ok: false, error: this.failWith } : { ok: true };
  }

  async decide(input: { vorxosMessageId: string; decision: 'APPROVE' | 'DECLINE' }): Promise<ProvisionResult> {
    if (this.failDecisionWith) return { ok: false, error: this.failDecisionWith };
    this.decisions.push({ vorxosMessageId: input.vorxosMessageId, decision: input.decision });
    return { ok: true };
  }

  async syncSender(input: { firmId: string; action: 'ADD' | 'REMOVE'; rule: SenderRule }): Promise<ProvisionResult> {
    const rules = (this.rules.get(input.firmId) ?? []).filter((r) => !(r.kind === input.rule.kind && r.value === input.rule.value));
    if (input.action === 'ADD') rules.push(input.rule);
    this.rules.set(input.firmId, rules);
    return { ok: true };
  }

  /**
   * What VorxOS would decide for mail from `from` (business 25.4): blocked → discarded, listed and proven → imported, anything else
   * held. Tests use it to produce the webhook events a real inbox would send, so "approve and add" changes the next outcome.
   */
  outcomeFor(firmId: string, from: string, proven = true): { type: 'EMAIL_IMPORTED' | 'EMAIL_HELD' | 'EMAIL_DISCARDED'; reason: string | null } {
    const rules = this.rules.get(firmId) ?? [];
    const domain = from.split('@')[1] ?? '';
    const hit = (kind: SenderRule['kind']) => rules.some((r) => r.kind === kind && (r.value === from || r.value === domain));
    if (hit('BLOCK')) return { type: 'EMAIL_DISCARDED', reason: 'BLOCKED' };
    if (hit('EMAIL') || hit('DOMAIN')) return proven ? { type: 'EMAIL_IMPORTED', reason: null } : { type: 'EMAIL_HELD', reason: 'NOT_PROVEN' };
    return { type: 'EMAIL_HELD', reason: 'UNVERIFIED_SENDER' };
  }
}
