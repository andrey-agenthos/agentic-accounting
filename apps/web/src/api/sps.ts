import {
  spsActivate, spsCreate, spsDelete, spsGet, spsList, spsUpdate,
  spUsersDisable, spUsersEnable, spUsersInvite, spUsersResend, spUsersRevoke,
  type ListInput, type ListOutput, type SpFields, type SpRow,
} from '@sp/contracts';
import { api } from './client';

/** The grid reads flat keys; nested server fields are lifted here. */
export type SpListRow = SpRow & { user_state: SpRow['user']['state']; assignee_names: string };
const flat = (r: SpRow): SpListRow => ({ ...r, user_state: r.user.state, assignee_names: r.assignees.map((a) => a.name).join(', ') });

export const listSps = async (input: ListInput): Promise<ListOutput<SpListRow>> => {
  const page = await api.call(spsList, { body: input });
  return { ...page, items: page.items.map(flat) };
};
export const fetchSp = (id: string): Promise<SpRow> => api.call(spsGet, { params: { spId: id } });
export const createSp = (fields: SpFields & { name: string }): Promise<SpRow> => api.call(spsCreate, { body: fields });
export const updateSp = (id: string, version: number, fields: SpFields): Promise<SpRow> =>
  api.call(spsUpdate, { params: { spId: id }, body: { ...fields, expected_version: version } });
export const activateSp = (row: SpRow): Promise<SpRow> => api.call(spsActivate, { params: { spId: row.id }, body: { expected_version: row.version } });
export const deleteSpDraft = (id: string) => api.call(spsDelete, { params: { spId: id } });

export const inviteSpUser = (spId: string, email: string) => api.call(spUsersInvite, { params: { spId }, body: { email } });
export const resendSpUser = (spId: string) => api.call(spUsersResend, { params: { spId } });
export const revokeSpUser = (spId: string) => api.call(spUsersRevoke, { params: { spId } });
export const disableSpUser = (spId: string) => api.call(spUsersDisable, { params: { spId } });
export const enableSpUser = (spId: string) => api.call(spUsersEnable, { params: { spId } });
