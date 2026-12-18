import {
  feesCollectionList, feesCollectionSummary, feesLedger, feesMarkPaidBulk, feesRecordPayment,
  type FeeCollectionRow, type FeeCollectionSummary, type FeeLedger, type FeeRecordPaymentOutput, type ListInput, type ListOutput,
} from '@sp/contracts';
import { api } from './client';

/** Naplata (business 29): the firm's own fee income, by collection month. */
export const fetchFeeCollectionSummary = (month: string): Promise<FeeCollectionSummary> => api.call(feesCollectionSummary, { body: { month } });
export const listFeeCollection = (month: string, input: ListInput): Promise<ListOutput<FeeCollectionRow>> => api.call(feesCollectionList, { body: { ...input, month } });
export const fetchFeeLedger = (spId: string): Promise<FeeLedger> => api.call(feesLedger, { params: { spId } });
/** `preview` only shows how the amount would be split over the open charges, oldest first. */
export const recordFeePayment = (spId: string, body: { amount: string; paid_on: string; note?: string; preview?: boolean }): Promise<FeeRecordPaymentOutput> =>
  api.call(feesRecordPayment, { params: { spId }, body: { preview: false, ...body } });
export const markFeesPaid = (month: string, spIds: readonly string[], paidOn: string) =>
  api.call(feesMarkPaidBulk, { body: { month, sp_ids: [...spIds], paid_on: paidOn } });
