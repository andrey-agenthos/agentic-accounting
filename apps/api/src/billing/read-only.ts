import type { SubscriptionStatus } from '@sp/contracts';

export type ReadOnlyReason = 'CLOSED' | 'TRIAL_EXPIRED' | 'PAST_DUE' | 'PAUSED' | 'CANCELLED';

export type SubscriptionFacts = {
  status: SubscriptionStatus;
  trialEndsAt: Date;
  graceEndsAt: Date | null;
  closedAt: Date | null;
};

/**
 * Read-only mode (business 19.4): view and export only. A closed firm (19.6), an unsubscribed firm after its trial, a
 * firm past the grace period after a failed payment, and a paused or cancelled subscription are read-only.
 */
export function readOnlyReason(f: SubscriptionFacts, now: Date): ReadOnlyReason | null {
  if (f.closedAt) return 'CLOSED';
  if (f.status === 'trialing') return now > f.trialEndsAt ? 'TRIAL_EXPIRED' : null;
  if (f.status === 'past_due') return f.graceEndsAt && now >= f.graceEndsAt ? 'PAST_DUE' : null;
  if (f.status === 'paused') return 'PAUSED';
  if (f.status === 'cancelled') return 'CANCELLED';
  return null;
}
