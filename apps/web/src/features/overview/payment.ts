import type { FilingKind, ObligationRow } from '@sp/contracts';
import { fetchObligations, markObligationPaid, unmarkObligationPaid } from '@/api';
import { todayIso } from '@/shared/dates';

/** A payment made here, kept with the version it produced so it can be undone. */
export type Payment = { spId: string; row: ObligationRow };

/** Pays the month's open obligation of one kind in full, today. Nothing to pay (no charge, already paid) gives none. */
export async function payMonthObligation(spId: string, month: string, kind: FilingKind | 'SERVICE_FEE'): Promise<Payment[]> {
  const open = (await fetchObligations(spId, month)).filter((o) => o.kind === kind && (o.status === 'OPEN' || o.status === 'PAID_PARTLY'));
  const paid: Payment[] = [];
  for (const o of open) paid.push({ spId, row: await markObligationPaid(spId, o, todayIso()) });
  return paid;
}

/** Undoes the manual payments of the month's obligation of one kind. A payment matched from a statement stays (undone there). */
export async function unpayMonthObligation(spId: string, month: string, kind: FilingKind | 'SERVICE_FEE'): Promise<void> {
  const done = (await fetchObligations(spId, month)).filter((o) => o.kind === kind && o.status === 'PAID' && o.paid_via === 'MANUAL');
  for (const o of done) await unmarkObligationPaid(spId, o);
}

export const undoPayments = async (paid: readonly Payment[]): Promise<void> => {
  await Promise.all(paid.map(({ spId, row }) => unmarkObligationPaid(spId, row)));
};
