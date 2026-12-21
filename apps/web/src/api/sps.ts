import {
  spsActivate, spsCategoryHistory, spsCreate, spsDelete, spsGet, spsList, spsSetCategory, spsUpdate,
  spUsersDisable, spUsersEnable, spUsersInvite, spUsersResend, spUsersRevoke,
  type ListInput, type ListOutput, type SpCategoryChange, type SpFields, type SpRegimePeriod, type SpRow,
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
/** The dated category / PDV change (business 26.1) and its history. */
export const setSpCategory = (spId: string, input: SpCategoryChange): Promise<SpRow> => api.call(spsSetCategory, { params: { spId }, body: input });
export const fetchSpCategoryHistory = (spId: string): Promise<{ items: SpRegimePeriod[] }> => api.call(spsCategoryHistory, { params: { spId } });
export const deleteSpDraft = (id: string) => api.call(spsDelete, { params: { spId: id } });

export const inviteSpUser = (spId: string, email: string) => api.call(spUsersInvite, { params: { spId }, body: { email } });
export const resendSpUser = (spId: string) => api.call(spUsersResend, { params: { spId } });
export const revokeSpUser = (spId: string) => api.call(spUsersRevoke, { params: { spId } });
export const disableSpUser = (spId: string) => api.call(spUsersDisable, { params: { spId } });
export const enableSpUser = (spId: string) => api.call(spUsersEnable, { params: { spId } });

/** The SPs the signed-in user can switch between: the whole firm list for staff, only their own SP for an SP user. */
export type SwitcherSp = Pick<SpRow, 'id' | 'name' | 'owner_name' | 'activity_code' | 'over_limit_since' | 'pdv_status' | 'books'>;
export async function listSwitcherSps(spId: string | null): Promise<SwitcherSp[]> {
  if (spId) return [await fetchSp(spId)];
  // 200 is the most one page may hold; a bigger firm needs the following pages too.
  const items: SwitcherSp[] = [];
  let after: string | undefined;
  do {
    const page = await api.call(spsList, { body: { first: 200, sort: [{ field: 'name', direction: 'asc' }], ...(after ? { after } : {}) } });
    items.push(...page.items);
    after = page.page_info.has_next ? (page.page_info.end_cursor ?? undefined) : undefined;
  } while (after);
  return items;
}
