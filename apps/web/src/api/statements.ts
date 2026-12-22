import {
  firmTransactionsList, firmTransactionsSummary, matchingRun, reviewDecide, statementUploadsList, statementsBook, statementsCountBoth, statementsCreate, statementsDelete, statementsGet, statementsList,
  statementsResolveWarning, statementsUploadUrls, transactionsGet, transactionsList,
  type Decision, type FirmTransactionRow, type FirmTransactionsSummary, type ListInput, type ListOutput, type StatementRow, type TransactionRow, type UploadRow,
} from '@sp/contracts';
import { ApiError } from '@sp/api-client';
import { api } from './client';

/** Bank statements, transactions and the review queue (business 11, 12). */
export const listTransactions = (spId: string, input: ListInput): Promise<ListOutput<TransactionRow>> =>
  api.call(transactionsList, { params: { spId }, body: input });
export const fetchTransaction = (spId: string, id: string) => api.call(transactionsGet, { params: { spId, id } });
export const decideTransaction = (spId: string, id: string, decision: Decision) =>
  api.call(reviewDecide, { params: { spId, id }, body: decision });
/** Firm-wide: every SP's lines with their work-queue state, and what blocks the monthly send (business 12.5.5). */
export const listFirmTransactions = (input: ListInput): Promise<ListOutput<FirmTransactionRow>> => api.call(firmTransactionsList, { body: input });
export const fetchFirmTransactionsSummary = (): Promise<FirmTransactionsSummary> => api.call(firmTransactionsSummary, {});
export const runMatching = (spId: string) => api.call(matchingRun, { params: { spId } });

export const listStatements = (spId: string, input: ListInput): Promise<ListOutput<StatementRow>> =>
  api.call(statementsList, { params: { spId }, body: input });
export const fetchStatement = (spId: string, id: string) => api.call(statementsGet, { params: { spId, id } });
export const bookStatement = (spId: string, id: string, version: number) => api.call(statementsBook, { params: { spId, id }, body: { expected_version: version } });
export const resolveStatementWarning = (spId: string, id: string, index: number) => api.call(statementsResolveWarning, { params: { spId, id, index } });
export const countStatementWithDuplicate = (spId: string, id: string) => api.call(statementsCountBoth, { params: { spId, id } });
export const deleteStatement = (spId: string, id: string) => api.call(statementsDelete, { params: { spId, id } });
export const fetchUploads = async (spId: string): Promise<UploadRow[]> => (await api.call(statementUploadsList, { params: { spId } })).items;

/**
 * The browser upload path (tech spec 05 §5.4): one presigned URL per file, a PUT of the bytes straight to storage,
 * then one confirmation. Processing and queue position are server-side from here on.
 */
export async function uploadStatementFiles(spId: string, files: File[]): Promise<UploadRow[]> {
  const { uploads } = await api.call(statementsUploadUrls, { params: { spId }, body: { files: files.map((f) => ({ file_name: f.name, size_bytes: f.size })) } });
  await Promise.all(uploads.map(async (u, i) => {
    const res = await fetch(u.url, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: files[i]! });
    if (!res.ok) throw new ApiError(res.status, 'UPLOAD_INVALID', 'errors.UPLOAD_INVALID', undefined, undefined, undefined);
  }));
  return (await api.call(statementsCreate, { params: { spId }, body: { upload_ids: uploads.map((u) => u.upload_id) } })).items;
}
