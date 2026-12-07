import {
  reviewAcceptAll, reviewAskSp, reviewList, reviewMine, reviewSummary, rulesConfirm, rulesDelete, rulesList, rulesUpdate,
  type ListInput, type ListOutput, type RuleRow, type TransactionRow,
} from '@sp/contracts';
import { api } from './client';

/** Matching: the review queue and the learned rules (business 12.4, 12.5). */
export const listReview = (spId: string, input: ListInput): Promise<ListOutput<TransactionRow>> => api.call(reviewList, { params: { spId }, body: input });
export const listMyQuestions = (spId: string, input: ListInput): Promise<ListOutput<TransactionRow>> => api.call(reviewMine, { params: { spId }, body: input });
export const fetchReviewSummary = (spId: string) => api.call(reviewSummary, { params: { spId } });
export const acceptAllReview = (spId: string, ids: readonly string[]) => api.call(reviewAcceptAll, { params: { spId }, body: { ids: [...ids] } });
export const askSp = (spId: string, ids: readonly string[], ask = true) => api.call(reviewAskSp, { params: { spId }, body: { ids: [...ids], ask } });

export const listRules = (spId: string, input: ListInput): Promise<ListOutput<RuleRow>> => api.call(rulesList, { params: { spId }, body: input });
export const updateRule = (spId: string, id: string, version: number, patch: { status?: RuleRow['status']; outcome_class?: RuleRow['outcome_class']; customer_id?: string | null }) =>
  api.call(rulesUpdate, { params: { spId, id }, body: { expected_version: version, ...patch } });
export const confirmRule = (spId: string, id: string) => api.call(rulesConfirm, { params: { spId, id } });
export const deleteRule = (spId: string, id: string) => api.call(rulesDelete, { params: { spId, id } });
