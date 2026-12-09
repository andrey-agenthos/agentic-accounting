/**
 * The firm's mailbox on the provider side (tech spec 12.2): VorxOS keeps a client group with one inbox per firm. Until its R25
 * release A exists the fake adapter says yes, so the screens and the owner's flow can be built and tested. The VorxOS adapter
 * replaces it by binding another class to the token (and moves the call into the `vorxos-sync` job, tech 12.2).
 */
export const EMAIL_INTAKE_PROVIDER = Symbol('EMAIL_INTAKE_PROVIDER');

export type ProvisionResult = { ok: true } | { ok: false; error: string };

export interface EmailIntakeProvider {
  /** Makes the address receive mail for the firm. Idempotent on the firm id. */
  provision(input: { firmId: string; address: string }): Promise<ProvisionResult>;
}

export class FakeEmailIntakeProvider implements EmailIntakeProvider {
  /** Tests flip it to see the failed state. */
  failWith: string | null = null;
  async provision(): Promise<ProvisionResult> {
    return this.failWith ? { ok: false, error: this.failWith } : { ok: true };
  }
}
