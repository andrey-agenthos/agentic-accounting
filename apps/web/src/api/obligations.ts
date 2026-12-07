import {
  dashboardGet, emailRunPreview, emailRunReadiness, emailRunRetry, emailRunStart, emailRunStatus, obligationsList, obligationsMarkPaid, overviewGet, overviewList,
  type Dashboard, type EmailPreview, type EmailRunStatus, type ListInput, type ListOutput, type ObligationRow, type OverviewRow,
} from '@sp/contracts';
import { api } from './client';

/** Monthly overview, obligations, email run and the SP dashboard (business 06, 07, 08). */
export const listOverview = (month: string, input: ListInput): Promise<ListOutput<OverviewRow>> => api.call(overviewList, { body: { ...input, month } });
export const fetchOverviewRow = (spId: string, month: string): Promise<OverviewRow> => api.call(overviewGet, { params: { spId }, body: { month } });
export const fetchObligations = async (spId: string, month?: string): Promise<ObligationRow[]> =>
  (await api.call(obligationsList, { params: { spId }, body: month ? { month } : {} })).items;
export const markObligationPaid = (spId: string, o: Pick<ObligationRow, 'id' | 'version'>, paidOn: string, amount?: string): Promise<ObligationRow> =>
  api.call(obligationsMarkPaid, { params: { spId, id: o.id }, body: { paid_on: paidOn, expected_version: o.version, ...(amount ? { amount } : {}) } });

export const listReadiness = (month: string, input: ListInput): Promise<ListOutput<OverviewRow>> => api.call(emailRunReadiness, { body: { ...input, month } });
export const fetchEmailPreview = (spId: string, month: string): Promise<EmailPreview> => api.call(emailRunPreview, { params: { spId }, body: { month } });
export const startEmailRun = (month: string, spIds?: string[], resend = false) =>
  api.call(emailRunStart, { body: { month, resend, ...(spIds ? { sp_ids: spIds } : {}) } });
export const fetchEmailRunStatus = (month: string): Promise<EmailRunStatus> => api.call(emailRunStatus, { body: { month } });
export const retryFailedEmails = (month: string) => api.call(emailRunRetry, { body: { month } });

export const fetchDashboard = (spId: string, month?: string): Promise<Dashboard> => api.call(dashboardGet, { params: { spId }, body: month ? { month } : {} });
