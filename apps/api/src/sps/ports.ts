import type { Tx } from '@sp/db';

/**
 * What activating an entrepreneur sets in motion elsewhere (business 8.6). The obligations slice binds the real
 * adapter in `sps.module.ts`; the sps slice never imports it.
 */
export const SP_ACTIVATION = Symbol('SP_ACTIVATION');
export interface SpActivation {
  /** Called in the activating transaction, after the status is ACTIVE. Must never fail the activation. */
  afterActivated(tx: Tx, input: { firmId: string; actorId: string; spId: string; registrationDate: string | null }): Promise<void>;
}
