/**
 * The firm's mailbox on the provider side (tech spec 12.2): VorxOS keeps a client group per firm with one group inbox, whose
 * address is the firm address. `VorxosEmailIntakeProvider` is the real adapter (`PARSER_DRIVER=vorxos`); the fake below says
 * yes so tests and local development need no network; production without VorxOS gets `UnconfiguredEmailIntakeProvider`.
 *
 * The app is the source of truth for sender rules and decisions; VorxOS gets copies. VorxOS has no blocking rule yet (V-9):
 * the app keeps its block list and declines held mail from a blocked sender itself (`EmailMessagesService.ingest`).
 */
export const EMAIL_INTAKE_PROVIDER = Symbol('EMAIL_INTAKE_PROVIDER');

/** `decide` error: approving came too late, the provider no longer has the message's files. */
export const FILES_GONE = 'FILES_GONE';

export type ProvisionResult = { ok: true } | { ok: false; error: string };

/** Where the firm's inbox lives at the provider. `address` is null when the provider leaves it to `EMAIL_INBOUND_DOMAIN`. */
export type ProvisionedInbox = { groupId: string; inboxId: string; address: string | null };

export type ProvisionInboxResult =
  | { ok: true; inbox: ProvisionedInbox }
  /** `taken`: the alias belongs to someone else at the provider (another firm, or another provider customer). */
  | { ok: false; error: string; taken?: { suggestions: string[] } };

export type AliasAvailability = {
  available: boolean;
  reason: 'INVALID' | 'RESERVED' | 'TAKEN' | null;
  /** Free aliases near the one asked about, when it is reserved or taken. */
  suggestions: string[];
};

export type SenderRule = { kind: 'EMAIL' | 'DOMAIN' | 'BLOCK'; value: string; spId: string | null };

export interface EmailIntakeProvider {
  /**
   * Makes `alias` the firm's address: creates the firm's group and inbox the first time (idempotent on the firm id), and on a
   * later call with another alias moves the inbox to it (the old address stops working at once, business R-25.2.3).
   */
  provisionInbox(input: { firmId: string; firmName: string; alias: string; groupId: string | null; inboxId: string | null }): Promise<ProvisionInboxResult>;
  /** Whether the provider would give this alias to the firm. Null when it cannot tell now (the save checks again). */
  checkAlias(alias: string): Promise<AliasAvailability | null>;
  /** A person's decision on a held message: approve imports it (once), decline deletes its files at once. Idempotent on the message id. */
  decide(input: { firmId: string; vorxosMessageId: string; decision: 'APPROVE' | 'DECLINE' }): Promise<ProvisionResult>;
  /** The copy of a sender rule VorxOS keeps (the app is the source of truth). Best effort: a failure never blocks the user. */
  syncSender(input: { firmId: string; inboxId: string | null; action: 'ADD' | 'REMOVE'; rule: SenderRule }): Promise<ProvisionResult>;
  /** Pauses or resumes the inbox (business 25.7): while paused the provider reads nothing and charges nothing. Best effort. */
  setPaused(input: { firmId: string; inboxId: string | null; paused: boolean }): Promise<ProvisionResult>;
}

export class FakeEmailIntakeProvider implements EmailIntakeProvider {
  /** Tests flip it to see the failed state. */
  failWith: string | null = null;
  /** Tests flip it to see a decision the provider refuses. */
  failDecisionWith: string | null = null;
  /** Aliases another provider customer holds: provisioning them fails as taken, and the check says so. */
  readonly takenElsewhere = new Set<string>();
  readonly decisions: { vorxosMessageId: string; decision: 'APPROVE' | 'DECLINE' }[] = [];
  readonly rules = new Map<string, SenderRule[]>();
  /** firm id → alias it holds here. */
  private readonly held = new Map<string, string>();

  private suggestionsFor(alias: string): string[] {
    const out: string[] = [];
    for (let n = 2; out.length < 3 && n < 50; n++) {
      const s = `${alias.slice(0, 29)}-${n}`;
      if (!this.isTaken(s)) out.push(s);
    }
    return out;
  }

  private isTaken(alias: string, firmId?: string): boolean {
    if (this.takenElsewhere.has(alias)) return true;
    for (const [firm, a] of this.held) if (a === alias && firm !== firmId) return true;
    return false;
  }

  async provisionInbox(input: { firmId: string; alias: string }): Promise<ProvisionInboxResult> {
    if (this.failWith) return { ok: false, error: this.failWith };
    if (this.isTaken(input.alias, input.firmId)) return { ok: false, error: 'ADDRESS_TAKEN', taken: { suggestions: this.suggestionsFor(input.alias) } };
    this.held.set(input.firmId, input.alias);
    return { ok: true, inbox: { groupId: `fake-group-${input.firmId}`, inboxId: `fake-inbox-${input.firmId}`, address: null } };
  }

  async checkAlias(alias: string): Promise<AliasAvailability> {
    return this.takenElsewhere.has(alias) ? { available: false, reason: 'TAKEN', suggestions: this.suggestionsFor(alias) } : { available: true, reason: null, suggestions: [] };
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

  readonly paused = new Map<string, boolean>();

  async setPaused(input: { firmId: string; paused: boolean }): Promise<ProvisionResult> {
    this.paused.set(input.firmId, input.paused);
    return { ok: true };
  }

  /**
   * What VorxOS would decide for mail from `from` (business 25.4): listed and proven → imported, anything else held. Blocking is
   * the app's own rule (VorxOS holds such mail; the app declines it). Tests use it to produce the webhook events a real inbox
   * would send, so "approve and add" changes the next outcome.
   */
  outcomeFor(firmId: string, from: string, proven = true): { type: 'EMAIL_IMPORTED' | 'EMAIL_HELD'; reason: string | null } {
    const rules = this.rules.get(firmId) ?? [];
    const domain = from.split('@')[1] ?? '';
    const hit = (kind: SenderRule['kind']) => rules.some((r) => r.kind === kind && (r.value === from || r.value === domain));
    if (hit('EMAIL') || hit('DOMAIN')) return proven ? { type: 'EMAIL_IMPORTED', reason: null } : { type: 'EMAIL_HELD', reason: 'NOT_PROVEN' };
    return { type: 'EMAIL_HELD', reason: 'UNVERIFIED_SENDER' };
  }
}

/** Production without VorxOS: nothing is created anywhere, and the screen says the address is not ready. */
export class UnconfiguredEmailIntakeProvider implements EmailIntakeProvider {
  async provisionInbox(): Promise<ProvisionInboxResult> { return { ok: false, error: 'NOT_CONFIGURED' }; }
  async checkAlias(): Promise<null> { return null; }
  async decide(): Promise<ProvisionResult> { return { ok: false, error: 'NOT_CONFIGURED' }; }
  async syncSender(): Promise<ProvisionResult> { return { ok: false, error: 'NOT_CONFIGURED' }; }
  async setPaused(): Promise<ProvisionResult> { return { ok: false, error: 'NOT_CONFIGURED' }; }
}
