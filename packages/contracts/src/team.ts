import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema } from './common';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });

export const MEMBER_ROLES = ['OWNER', 'ACCOUNTANT'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export const MEMBER_STATUSES = ['INVITED', 'ACTIVE', 'DISABLED'] as const;

/** Business 5.1: at least 10 characters. The strength rule (zxcvbn >= 3) joins when the library is added. */
export const PasswordSchema = z.string().min(10, msg('invite.err_password')).max(256, msg('invite.err_password'));

/** One line of the team list: a member, or a pending invitation that has no account yet (id = the invitation). */
export const TeamRowSchema = z.object({
  id: IdSchema,
  kind: z.enum(['MEMBER', 'INVITATION']),
  user_id: IdSchema.nullable(),
  name: z.string().nullable(),
  email: z.string(),
  role: z.enum(MEMBER_ROLES),
  status: z.enum(MEMBER_STATUSES),
  assigned_count: z.number().int(),
  expires_at: z.string().nullable(),
  version: z.number().int(),
});
export type TeamRow = z.infer<typeof TeamRowSchema>;

const IdParams = z.object({ id: IdSchema });
const OkSchema = z.object({ ok: z.literal(true) });
const VersionBody = z.object({ expected_version: z.number().int().min(1) });

export const TeamInviteSchema = z.object({ email: z.email(msg('customer_form.err_email')), role: z.enum(MEMBER_ROLES) });

export const teamList = defineOperation({
  name: 'team.list', method: 'GET', path: '/firm/team', scope: 'firm', permission: 'team:manage',
  output: z.object({ rows: z.array(TeamRowSchema) }), read: true, errors: ['FORBIDDEN'], mcp: { expose: true },
});
export const teamInvite = defineOperation({
  name: 'team.invite', method: 'POST', path: '/firm/team/invitations', scope: 'firm', permission: 'team:manage',
  body: TeamInviteSchema, output: TeamRowSchema, read: false, errors: ['VALIDATION_FAILED', 'ALREADY_MEMBER', 'FORBIDDEN'], events: ['member.invited'],
});
export const teamResend = defineOperation({
  name: 'team.resend', method: 'POST', path: '/firm/team/invitations/:id/resend', scope: 'firm', permission: 'team:manage',
  params: IdParams, output: TeamRowSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['member.invited'],
});
export const teamRevoke = defineOperation({
  name: 'team.revoke', method: 'POST', path: '/firm/team/invitations/:id/revoke', scope: 'firm', permission: 'team:manage',
  params: IdParams, output: OkSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['member.invitation_revoked'],
});
export const teamChangeRole = defineOperation({
  name: 'team.change_role', method: 'PATCH', path: '/firm/team/members/:id', scope: 'firm', permission: 'team:manage',
  params: IdParams, body: VersionBody.extend({ role: z.enum(MEMBER_ROLES) }), output: TeamRowSchema, read: false,
  errors: ['LAST_OWNER', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['member.role_changed'],
});
export const teamDisable = defineOperation({
  name: 'team.disable', method: 'POST', path: '/firm/team/members/:id/disable', scope: 'firm', permission: 'team:manage',
  params: IdParams, body: VersionBody, output: TeamRowSchema, read: false,
  errors: ['LAST_OWNER', 'INVALID_STATE', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['member.disabled'],
});
export const teamEnable = defineOperation({
  name: 'team.enable', method: 'POST', path: '/firm/team/members/:id/enable', scope: 'firm', permission: 'team:manage',
  params: IdParams, body: VersionBody, output: TeamRowSchema, read: false,
  errors: ['INVALID_STATE', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['member.enabled'],
});
/** Only a member who never acted can be removed; everyone else is disabled so the audit trail keeps its author. */
export const teamRemove = defineOperation({
  name: 'team.remove', method: 'DELETE', path: '/firm/team/members/:id', scope: 'firm', permission: 'team:manage',
  params: IdParams, output: OkSchema, read: false, errors: ['LAST_OWNER', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['member.removed'],
});
export const teamAssign = defineOperation({
  name: 'team.assign', method: 'POST', path: '/firm/team/members/:id/assignments', scope: 'firm', permission: 'team:manage',
  params: IdParams, body: z.object({ assign: z.array(IdSchema).max(500).default([]), unassign: z.array(IdSchema).max(500).default([]) }),
  output: TeamRowSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['member.assigned'],
});

// ── Accepting an invitation (public: the link is the credential) ───────────────────────────────
export const InvitationTokenSchema = z.string().min(20).max(200);

export const InvitationPreviewSchema = z.object({
  kind: z.enum(['MEMBER', 'SP_USER']),
  email: z.string(),
  firm_name: z.string(),
  inviter_name: z.string(),
  sp_name: z.string().nullable(),
  role: z.enum(MEMBER_ROLES).nullable(),
  /** True when this email already has an account: the invitee signs in instead of choosing a password. */
  account_exists: z.boolean(),
  expires_at: z.string(),
});
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;

export const InvitationAcceptSchema = z.object({
  token: InvitationTokenSchema,
  name: z.string().trim().min(1, msg('invite.err_name')).max(200),
  password: PasswordSchema,
});

export const invitationsPreview = defineOperation({
  name: 'invitations.preview', method: 'POST', path: '/invitations/preview', scope: 'public',
  body: z.object({ token: InvitationTokenSchema }), output: InvitationPreviewSchema, read: true, errors: ['INVITATION_INVALID', 'RATE_LIMITED'],
});
export const invitationsAccept = defineOperation({
  name: 'invitations.accept', method: 'POST', path: '/invitations/accept', scope: 'public',
  body: InvitationAcceptSchema, output: OkSchema, read: false, errors: ['INVITATION_INVALID', 'VALIDATION_FAILED', 'INVALID_STATE', 'ALREADY_MEMBER', 'SP_USER_EXISTS', 'RATE_LIMITED'],
  events: ['invitation.accepted'],
});
export const invitationsAcceptSignedIn = defineOperation({
  name: 'invitations.accept_signed_in', method: 'POST', path: '/invitations/accept-signed-in', scope: 'user',
  body: z.object({ token: InvitationTokenSchema }), output: OkSchema, read: false,
  errors: ['INVITATION_INVALID', 'INVITATION_EMAIL_MISMATCH', 'ALREADY_MEMBER', 'SP_USER_EXISTS', 'UNAUTHENTICATED'], events: ['invitation.accepted'],
});
