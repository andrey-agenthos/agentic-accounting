import {
  invitationsAccept, invitationsAcceptSignedIn, invitationsPreview,
  teamAssign, teamChangeRole, teamDisable, teamEnable, teamInvite, teamList, teamRemove, teamResend, teamRevoke,
  type InvitationPreview, type ListInput, type ListOutput, type MemberRole, type TeamRow,
} from '@sp/contracts';
import { runList } from '@/mock/list-engine';
import { api } from './client';

/** The team is small: one GET, then the shared list engine filters and sorts it like any other list. */
export type TeamListRow = TeamRow & { display_name: string };
const flat = (r: TeamRow): TeamListRow => ({ ...r, display_name: r.name ?? r.email });

export async function listTeam(input: ListInput): Promise<ListOutput<TeamListRow>> {
  const { rows } = await api.call(teamList, {});
  return runList(rows.map(flat), input, { search: (r) => `${r.display_name} ${r.email}`, numeric: ['assigned_count'] });
}
export const fetchTeamRow = async (id: string): Promise<TeamRow | undefined> => (await api.call(teamList, {})).rows.find((r) => r.id === id);

export const inviteMember = (email: string, role: MemberRole) => api.call(teamInvite, { body: { email, role } });
export const resendInvitation = (id: string) => api.call(teamResend, { params: { id } });
export const revokeInvitation = (id: string) => api.call(teamRevoke, { params: { id } });
export const changeRole = (row: TeamRow, role: MemberRole) => api.call(teamChangeRole, { params: { id: row.id }, body: { expected_version: row.version, role } });
export const disableMember = (row: TeamRow) => api.call(teamDisable, { params: { id: row.id }, body: { expected_version: row.version } });
export const enableMember = (row: TeamRow) => api.call(teamEnable, { params: { id: row.id }, body: { expected_version: row.version } });
export const removeMember = (id: string) => api.call(teamRemove, { params: { id } });
export const assignSps = (id: string, assign: string[], unassign: string[]) => api.call(teamAssign, { params: { id }, body: { assign, unassign } });

export const previewInvitation = (token: string): Promise<InvitationPreview> => api.call(invitationsPreview, { body: { token } });
export const acceptInvitation = (body: { token: string; name: string; password: string }) => api.call(invitationsAccept, { body });
export const acceptInvitationSignedIn = (token: string) => api.call(invitationsAcceptSignedIn, { body: { token } });
