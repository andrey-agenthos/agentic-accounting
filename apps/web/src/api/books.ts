import {
  kpoList, kpoSummary, krList, krSummary, kssAssetCreate, kssAssetDelete, kssAssetDispose, kssAssetGet, kssAssets, kssDepreciate, kssEntries,
  type FixedAssetInput, type FixedAssetRow, type KpoRow, type KpoSummary, type KrRow, type KrSummary, type KssEntryRow, type ListInput, type ListOutput,
} from '@sp/contracts';
import { api } from './client';

/** The books of a bigger SP besides the income book (business 26.6-26.8). */
export const listKr = (spId: string, input: ListInput): Promise<ListOutput<KrRow>> => api.call(krList, { params: { spId }, body: input });
export const fetchKrSummary = (spId: string, year: number): Promise<KrSummary> => api.call(krSummary, { params: { spId }, body: { year } });
export const listKpo = (spId: string, input: ListInput): Promise<ListOutput<KpoRow>> => api.call(kpoList, { params: { spId }, body: input });
export const fetchKpoSummary = (spId: string, year: number): Promise<KpoSummary> => api.call(kpoSummary, { params: { spId }, body: { year } });
export const listKssEntries = (spId: string, input: ListInput): Promise<ListOutput<KssEntryRow>> => api.call(kssEntries, { params: { spId }, body: input });
export const listAssets = (spId: string, input: ListInput): Promise<ListOutput<FixedAssetRow>> => api.call(kssAssets, { params: { spId }, body: input });
export const fetchAsset = (spId: string, id: string): Promise<FixedAssetRow> => api.call(kssAssetGet, { params: { spId, id } });
export const createAsset = (spId: string, body: FixedAssetInput): Promise<FixedAssetRow> => api.call(kssAssetCreate, { params: { spId }, body });
export const disposeAsset = (spId: string, id: string, version: number, body: { disposed_on: string; sale_value: string }): Promise<FixedAssetRow> =>
  api.call(kssAssetDispose, { params: { spId, id }, body: { ...body, expected_version: version } });
export const deleteAsset = (spId: string, id: string) => api.call(kssAssetDelete, { params: { spId, id } });
export const runDepreciation = (spId: string, year: number) => api.call(kssDepreciate, { params: { spId }, body: { year } });
