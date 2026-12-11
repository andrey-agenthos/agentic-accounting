import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema, SpParamsSchema } from './common';
import { isValidJib } from './customers';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });

export const SP_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'CLOSED', 'ENDED'] as const;
export type SpStatus = (typeof SP_STATUSES)[number];
/** How an SP is taxed (business 22.2). `STANDARD` is reserved: nothing sets it in the MVP. */
export const TAX_REGIMES = ['SMALL_LUMP_SUM', 'STANDARD'] as const;
export type TaxRegime = (typeof TAX_REGIMES)[number];
export const ACTIVITY_TYPES = ['PRIMARY', 'SUPPLEMENTARY', 'ADDITIONAL'] as const;
/** "Pozvan" / "Aktivan" / "Nije pozvan" (+ disabled), business 5.2a. */
export const SP_USER_STATES = ['NOT_INVITED', 'INVITED', 'ACTIVE', 'DISABLED'] as const;
export type SpUserState = (typeof SP_USER_STATES)[number];

/** JMBG control digit (ISO 7064-like mod 11 with weights 7..2 twice). */
export function isValidJmbg(value: string): boolean {
  if (!/^\d{13}$/.test(value)) return false;
  const d = [...value].map(Number);
  const weights = [7, 6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, w, i) => acc + w * d[i]!, 0);
  let control = 11 - (sum % 11);
  if (control === 11) control = 0;
  return control !== 10 && control === d[12];
}

export const maskJmbg = (value: string): string => `${'•'.repeat(9)}${value.slice(-4)}`;

const optional = (max: number) => z.string().trim().max(max).optional();
const money = z.string().trim().regex(/^\d{1,10}([.,]\d{1,2})?$/, msg('sp_form.err_fee'));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg('sp_form.err_date'));

/** Every field is optional: a draft is saved as it is typed (business 5.3 "autosave"). Rules apply to what is present. */
export const SpFieldsSchema = z.object({
  name: z.string().trim().min(1, msg('sp_form.err_name')).max(200).optional(),
  jib: z.string().trim().refine(isValidJib, msg('customer_form.err_jib')).optional(),
  activity_code: optional(20),
  activity_type: z.enum(ACTIVITY_TYPES).optional(),
  registration_date: isoDate.optional(),
  municipality: optional(100),
  /** A municipality picked from the list; the API then writes `municipality` as "code name". */
  municipality_id: IdSchema.optional(),
  address: optional(200),
  city: optional(100),
  postal_code: optional(20),
  /** Only "not in PDV" is supported (AC-5.4); the value is checked, not stored. */
  pdv_status: z.enum(['NOT_IN_PDV', 'IN_PDV']).optional(),
  small_entrepreneur: z.boolean().optional(),
  owner_name: z.string().trim().min(1, msg('sp_form.err_owner')).max(200).optional(),
  /** Sent only when entered or changed; the API never returns it whole. */
  jmbg: z.string().trim().refine(isValidJmbg, msg('sp_form.err_jmbg')).optional(),
  contact_email: z.email(msg('customer_form.err_email')).optional(),
  second_email: z.email(msg('customer_form.err_email')).optional(),
  phone: optional(40),
  home_address: optional(200),
  monthly_fee: money.optional(),
});
export type SpFields = z.infer<typeof SpFieldsSchema>;

function refineSp(v: SpFields, ctx: z.RefinementCtx): void {
  if (v.pdv_status === 'IN_PDV') ctx.addIssue({ code: 'custom', path: ['pdv_status'], ...msg('sp_form.err_pdv_unsupported') });
  if (v.registration_date && v.registration_date > new Date().toISOString().slice(0, 10)) {
    ctx.addIssue({ code: 'custom', path: ['registration_date'], ...msg('sp_form.err_date_future') });
  }
}

/** The wizard form: all fields optional but valid when present (a draft is saved as typed). */
export const SpFormSchema = SpFieldsSchema.superRefine(refineSp);
export const SpCreateSchema = SpFieldsSchema.extend({ name: z.string(msg('sp_form.err_name')).trim().min(1, msg('sp_form.err_name')).max(200) }).superRefine(refineSp);
export const SpUpdateSchema = SpFieldsSchema.extend({ expected_version: z.number().int().min(1) }).superRefine(refineSp);
export const SpVersionSchema = z.object({ expected_version: z.number().int().min(1) });

/** What must be present before a DRAFT can become ACTIVE. Bank accounts and the opening state join in a later pass. */
export const SP_REQUIRED_FIELDS = [
  'name', 'jib', 'activity_code', 'activity_type', 'registration_date', 'municipality', 'address', 'city',
  'small_entrepreneur', 'owner_name', 'jmbg', 'contact_email',
] as const;

export function missingSpFields(sp: {
  name: string; jib: string | null; activity_code: string | null; activity_type: string | null; registration_date: string | null;
  municipality: string | null; address: string | null; city: string | null; small_entrepreneur: boolean; owner_name: string;
  has_jmbg: boolean; contact_email: string | null;
}): string[] {
  const present: Record<(typeof SP_REQUIRED_FIELDS)[number], boolean> = {
    name: !!sp.name, jib: !!sp.jib, activity_code: !!sp.activity_code, activity_type: !!sp.activity_type,
    registration_date: !!sp.registration_date, municipality: !!sp.municipality, address: !!sp.address, city: !!sp.city,
    small_entrepreneur: sp.small_entrepreneur, owner_name: !!sp.owner_name, jmbg: sp.has_jmbg, contact_email: !!sp.contact_email,
  };
  return SP_REQUIRED_FIELDS.filter((f) => !present[f]);
}

export const SpUserInfoSchema = z.object({
  state: z.enum(SP_USER_STATES),
  email: z.string().nullable(),
  expires_at: z.string().nullable(),
});
export type SpUserInfo = z.infer<typeof SpUserInfoSchema>;

export const SpRowSchema = z.object({
  id: IdSchema,
  name: z.string(),
  status: z.enum(SP_STATUSES),
  jib: z.string().nullable(),
  activity_code: z.string().nullable(),
  activity_type: z.enum(ACTIVITY_TYPES).nullable(),
  registration_date: z.string().nullable(),
  municipality: z.string().nullable(),
  municipality_id: IdSchema.nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  postal_code: z.string().nullable(),
  small_entrepreneur: z.boolean(),
  owner_name: z.string(),
  jmbg_masked: z.string().nullable(),
  contact_email: z.string().nullable(),
  second_email: z.string().nullable(),
  phone: z.string().nullable(),
  home_address: z.string().nullable(),
  monthly_fee: z.string().nullable(),
  tax_regime: z.enum(TAX_REGIMES),
  /** The day this year's collected income passed the limit; null while the SP is SMALL (business 2.2, `OVER_LIMIT`). */
  over_limit_since: z.string().nullable(),
  user: SpUserInfoSchema,
  /** Accountants this SP is assigned to; empty means "Nedodijeljeni" (R-1.4.3). */
  assignees: z.array(z.object({ user_id: IdSchema, name: z.string() })),
  missing: z.array(z.string()),
  version: z.number().int(),
});
export type SpRow = z.infer<typeof SpRowSchema>;

export const SP_LIST_FIELDS = {
  name: { type: 'text', sortable: true, filterable: true },
  status: { type: 'enum', sortable: true, filterable: true },
  jib: { type: 'text', filterable: true },
  municipality: { type: 'text', sortable: true, filterable: true },
  owner_name: { type: 'text', sortable: true, filterable: true },
  user_state: { type: 'enum', sortable: true, filterable: true },
  unassigned: { type: 'boolean', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

const OkSchema = z.object({ ok: z.literal(true) });

export const spsList = defineOperation({
  name: 'sps.list', method: 'POST', path: '/firm/sps/query', scope: 'firm', permission: 'sps:read',
  body: ListInputSchema, output: listOutputSchema(SpRowSchema), read: true, errors: ['FORBIDDEN'], mcp: { expose: true },
});
export const spsCreate = defineOperation({
  name: 'sps.create', method: 'POST', path: '/firm/sps', scope: 'firm', permission: 'sps:write',
  body: SpCreateSchema, output: SpRowSchema, read: false, errors: ['VALIDATION_FAILED', 'SP_JIB_DUPLICATE', 'FORBIDDEN'], events: ['sp.created'],
});
export const spsGet = defineOperation({
  name: 'sps.get', method: 'GET', path: '/sp/:spId', scope: 'sp', permission: 'sps:read',
  params: SpParamsSchema, output: SpRowSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const spsUpdate = defineOperation({
  name: 'sps.update', method: 'PATCH', path: '/sp/:spId', scope: 'sp', permission: 'sps:write',
  params: SpParamsSchema, body: SpUpdateSchema, output: SpRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'SP_JIB_DUPLICATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp.updated'],
});
export const spsActivate = defineOperation({
  name: 'sps.activate', method: 'POST', path: '/sp/:spId/activate', scope: 'sp', permission: 'sps:write',
  params: SpParamsSchema, body: SpVersionSchema, output: SpRowSchema, read: false,
  errors: ['SP_INCOMPLETE', 'INVALID_STATE', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp.activated'],
});
/** Only an unfinished draft can be deleted; an ACTIVE SP is ended, never deleted. */
export const spsDelete = defineOperation({
  name: 'sps.delete', method: 'DELETE', path: '/sp/:spId', scope: 'sp', permission: 'sps:write',
  params: SpParamsSchema, output: OkSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp.deleted'],
});

// ── The SP's own login (business 5.2a) ─────────────────────────────────────────────────────────
export const SpUserInviteSchema = z.object({ email: z.email(msg('customer_form.err_email')) });

export const spUsersInvite = defineOperation({
  name: 'sp_users.invite', method: 'POST', path: '/sp/:spId/user/invitation', scope: 'sp', permission: 'sp_users:manage',
  params: SpParamsSchema, body: SpUserInviteSchema, output: SpUserInfoSchema, read: false,
  errors: ['VALIDATION_FAILED', 'SP_USER_EXISTS', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_user.invited'],
});
export const spUsersResend = defineOperation({
  name: 'sp_users.resend', method: 'POST', path: '/sp/:spId/user/invitation/resend', scope: 'sp', permission: 'sp_users:manage',
  params: SpParamsSchema, output: SpUserInfoSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_user.invited'],
});
export const spUsersRevoke = defineOperation({
  name: 'sp_users.revoke', method: 'POST', path: '/sp/:spId/user/invitation/revoke', scope: 'sp', permission: 'sp_users:manage',
  params: SpParamsSchema, output: SpUserInfoSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_user.invitation_revoked'],
});
export const spUsersDisable = defineOperation({
  name: 'sp_users.disable', method: 'POST', path: '/sp/:spId/user/disable', scope: 'sp', permission: 'sp_users:manage',
  params: SpParamsSchema, output: SpUserInfoSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_user.disabled'],
});
export const spUsersEnable = defineOperation({
  name: 'sp_users.enable', method: 'POST', path: '/sp/:spId/user/enable', scope: 'sp', permission: 'sp_users:manage',
  params: SpParamsSchema, output: SpUserInfoSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_user.enabled'],
});
