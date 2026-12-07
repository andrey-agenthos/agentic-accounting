import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { isValidJib } from './customers';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });
const OkSchema = z.object({ ok: z.literal(true) });
const optional = (max: number) => z.string().trim().max(max).optional();
/** Accepts "1500", "1500.5", "1500,50"; the service stores two decimals. */
export const MoneyInputSchema = z.string().trim().regex(/^\d{1,10}([.,]\d{1,2})?$/, msg('settings.err_money'));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg('sp_form.err_date'));

export const LANGUAGES = ['ba', 'en'] as const;
export const THEMES = ['light', 'dark', 'system'] as const;
/** The phrase a user types to confirm deleting their account (business 19.1). */
export const DELETE_CONFIRMATION = 'OBRIŠI';

// ── My account (business 19.1) ──────────────────────────────────────────────────────────────────
export const AccountSchema = z.object({
  id: IdSchema,
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  language: z.enum(LANGUAGES),
  theme: z.enum(THEMES),
});
export type Account = z.infer<typeof AccountSchema>;

export const AccountUpdateSchema = z.object({
  name: z.string().trim().min(1, msg('sp_form.err_name')).max(200).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
});
export const PreferencesSchema = z.object({ language: z.enum(LANGUAGES), theme: z.enum(THEMES) });

/** The personal data download (JSON): everything the platform holds about the user. */
export const PersonalExportSchema = z.object({
  generated_at: z.string(),
  user: z.object({ id: IdSchema, name: z.string(), email: z.string(), phone: z.string().nullable(), created_at: z.string() }),
  preferences: PreferencesSchema,
  memberships: z.array(z.object({ firm_name: z.string(), role: z.string(), status: z.string() })),
  sp_access: z.array(z.object({ firm_name: z.string(), sp_name: z.string() })),
  audit_events: z.array(z.object({ at: z.string(), action: z.string(), entity: z.string(), entity_id: z.string().nullable() })),
});
export type PersonalExport = z.infer<typeof PersonalExportSchema>;

export const AccountDeleteSchema = z.object({ confirm: z.literal(DELETE_CONFIRMATION, msg('settings.err_confirm')) });

export const accountGet = defineOperation({
  name: 'account.get', method: 'GET', path: '/me/account', scope: 'user', output: AccountSchema, read: true, errors: ['UNAUTHENTICATED'],
});
export const accountUpdate = defineOperation({
  name: 'account.update', method: 'PATCH', path: '/me/account', scope: 'user', body: AccountUpdateSchema, output: AccountSchema, read: false,
  errors: ['VALIDATION_FAILED', 'UNAUTHENTICATED'], events: ['account.updated'],
});
export const accountPreferences = defineOperation({
  name: 'account.preferences', method: 'PUT', path: '/me/preferences', scope: 'user', body: PreferencesSchema, output: AccountSchema, read: false,
  errors: ['VALIDATION_FAILED', 'UNAUTHENTICATED'], events: ['account.preferences_changed'],
});
export const accountExport = defineOperation({
  name: 'account.export', method: 'POST', path: '/me/export', scope: 'user', output: PersonalExportSchema, read: false,
  errors: ['UNAUTHENTICATED'], events: ['account.exported'],
});
/** AC-19.2: the last OWNER of a firm cannot delete their account (transfer ownership first). */
export const accountDelete = defineOperation({
  name: 'account.delete', method: 'POST', path: '/me/delete', scope: 'user', body: AccountDeleteSchema, output: OkSchema, read: false,
  errors: ['LAST_OWNER', 'VALIDATION_FAILED', 'UNAUTHENTICATED'], events: ['account.deleted'],
});

// ── Firm settings (business 19.2, OWNER) ────────────────────────────────────────────────────────
export const FEE_CHARGE_MODES = ['ADVANCE', 'ARREARS'] as const;

export const FirmSettingsFieldsSchema = z.object({
  name: z.string().trim().min(1, msg('sp_form.err_name')).max(200),
  jib: z.string().trim().refine((v) => v === '' || isValidJib(v), msg('customer_form.err_jib')).optional(),
  address: optional(200),
  city: optional(100),
  municipality: optional(100),
  email: z.string().trim().refine((v) => v === '' || z.email().safeParse(v).success, msg('customer_form.err_email')).optional(),
  phone: optional(40),
  license_number: optional(60),
  default_fee: MoneyInputSchema.or(z.literal('')).optional(),
  fee_due_day: z.number().int().min(1, msg('settings.err_due_day')).max(28, msg('settings.err_due_day')),
  fee_charge_mode: z.enum(FEE_CHARGE_MODES),
  fee_slip_purpose: optional(200),
});
export const FirmSettingsFormSchema = FirmSettingsFieldsSchema;
export const FirmSettingsUpdateSchema = FirmSettingsFieldsSchema.extend({ expected_version: z.number().int().min(1) });

export const FirmSettingsSchema = z.object({
  name: z.string(),
  jib: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  municipality: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  license_number: z.string().nullable(),
  default_fee: MoneyStringSchema.nullable(),
  fee_due_day: z.number().int(),
  fee_charge_mode: z.enum(FEE_CHARGE_MODES),
  fee_slip_purpose: z.string().nullable(),
  closed_at: z.string().nullable(),
  purge_after: z.string().nullable(),
  version: z.number().int(),
});
export type FirmSettings = z.infer<typeof FirmSettingsSchema>;

export const firmSettingsGet = defineOperation({
  name: 'firm_settings.get', method: 'GET', path: '/firm/settings', scope: 'firm', permission: 'firm_settings:read',
  output: FirmSettingsSchema, read: true, errors: ['FORBIDDEN'],
});
export const firmSettingsUpdate = defineOperation({
  name: 'firm_settings.update', method: 'PUT', path: '/firm/settings', scope: 'firm', permission: 'firm_settings:write',
  body: FirmSettingsUpdateSchema, output: FirmSettingsSchema, read: false, errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'READ_ONLY', 'FORBIDDEN'],
  events: ['firm_settings.updated'],
});

// ── Bank accounts: the firm's (fee receiving) and the SP's (business 19.2, 19.3) ───────────────
/** Digits and dashes as printed by banks; stored as digits only. */
const AccountNumberSchema = z.string().trim().regex(/^[\d-]{10,24}$/, msg('settings.err_account_number'));
const IbanSchema = z.string().trim().toUpperCase().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, msg('settings.err_iban'));

export const FirmBankAccountInputSchema = z.object({
  bank_name: optional(120),
  account_number: AccountNumberSchema,
  iban: IbanSchema.or(z.literal('')).optional(),
  is_default: z.boolean().optional(),
  is_active: z.boolean().optional(),
});
export const FirmBankAccountSchema = z.object({
  id: IdSchema,
  bank_name: z.string().nullable(),
  account_number: z.string(),
  iban: z.string().nullable(),
  is_default: z.boolean(),
  is_active: z.boolean(),
  version: z.number().int(),
});
export type FirmBankAccount = z.infer<typeof FirmBankAccountSchema>;
const FirmBankParams = z.object({ id: IdSchema });

export const firmBankAccountsList = defineOperation({
  name: 'firm_bank_accounts.list', method: 'GET', path: '/firm/bank-accounts', scope: 'firm', permission: 'firm_settings:read',
  output: z.object({ rows: z.array(FirmBankAccountSchema) }), read: true, errors: ['FORBIDDEN'],
});
export const firmBankAccountsCreate = defineOperation({
  name: 'firm_bank_accounts.create', method: 'POST', path: '/firm/bank-accounts', scope: 'firm', permission: 'firm_settings:write',
  body: FirmBankAccountInputSchema, output: FirmBankAccountSchema, read: false, errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'READ_ONLY', 'FORBIDDEN'],
  events: ['firm_bank_account.created'],
});
export const firmBankAccountsUpdate = defineOperation({
  name: 'firm_bank_accounts.update', method: 'PUT', path: '/firm/bank-accounts/:id', scope: 'firm', permission: 'firm_settings:write',
  params: FirmBankParams, body: FirmBankAccountInputSchema.extend({ expected_version: z.number().int().min(1) }), output: FirmBankAccountSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'NOT_FOUND', 'READ_ONLY', 'FORBIDDEN'], events: ['firm_bank_account.updated'],
});
export const firmBankAccountsDelete = defineOperation({
  name: 'firm_bank_accounts.delete', method: 'DELETE', path: '/firm/bank-accounts/:id', scope: 'firm', permission: 'firm_settings:write',
  params: FirmBankParams, output: OkSchema, read: false, errors: ['NOT_FOUND', 'READ_ONLY', 'FORBIDDEN'], events: ['firm_bank_account.deleted'],
});

export const SpBankAccountInputSchema = z.object({
  bank_name: optional(120),
  account_number: AccountNumberSchema,
  iban: IbanSchema.or(z.literal('')).optional(),
  currency: z.enum(['BAM', 'EUR', 'USD']),
  is_default: z.boolean().optional(),
  is_active: z.boolean().optional(),
});
export const SpBankAccountSchema = z.object({
  id: IdSchema,
  bank_name: z.string().nullable(),
  account_number: z.string(),
  iban: z.string().nullable(),
  currency: z.enum(['BAM', 'EUR', 'USD']),
  is_default: z.boolean(),
  is_active: z.boolean(),
  origin: z.enum(['MANUAL', 'STATEMENT']),
  version: z.number().int(),
});
export type SpBankAccount = z.infer<typeof SpBankAccountSchema>;
const SpBankParams = SpParamsSchema.extend({ id: IdSchema });

export const spBankAccountsList = defineOperation({
  name: 'sp_bank_accounts.list', method: 'GET', path: '/sp/:spId/bank-accounts', scope: 'sp', permission: 'bank_accounts:read',
  params: SpParamsSchema, output: z.object({ rows: z.array(SpBankAccountSchema) }), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
/** Restricted row (tech spec 90.2): read-only for the SP's own user. */
export const spBankAccountsCreate = defineOperation({
  name: 'sp_bank_accounts.create', method: 'POST', path: '/sp/:spId/bank-accounts', scope: 'sp', permission: 'sp_restricted:write',
  params: SpParamsSchema, body: SpBankAccountInputSchema, output: SpBankAccountSchema, read: false,
  errors: ['VALIDATION_FAILED', 'BANK_ACCOUNT_DUPLICATE', 'READ_ONLY', 'NOT_FOUND', 'FORBIDDEN'], events: ['bank_account.created'],
});
export const spBankAccountsUpdate = defineOperation({
  name: 'sp_bank_accounts.update', method: 'PUT', path: '/sp/:spId/bank-accounts/:id', scope: 'sp', permission: 'sp_restricted:write',
  params: SpBankParams, body: SpBankAccountInputSchema.extend({ expected_version: z.number().int().min(1) }), output: SpBankAccountSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'BANK_ACCOUNT_DUPLICATE', 'READ_ONLY', 'NOT_FOUND', 'FORBIDDEN'], events: ['bank_account.updated'],
});

// ── SP settings (business 19.3) ─────────────────────────────────────────────────────────────────
export const INCOME_COLUMN_VALUES = ['services', 'goods', 'products', 'other'] as const;
export const INVOICE_TEMPLATES = ['classic', 'modern'] as const;
/** Notification types an SP can opt out of (the e-mails the SP receives, business 18). */
export const SP_EMAIL_TYPES = ['invoice_reminder', 'obligation_due', 'limit_warning', 'statement_parsed', 'weekly_digest'] as const;
export const AUTO_APPLY_CLASSES = ['INVOICE_PAYMENT', 'BANK_FEE', 'CONTRIBUTION', 'INCOME_TAX', 'SERVICE_FEE'] as const;

export const SpFeeEntrySchema = z.object({ id: IdSchema, valid_from: z.string(), amount: MoneyStringSchema });

export const SpSettingsSchema = z.object({
  sp_id: IdSchema,
  invoice_number_pattern: z.string(),
  proforma_number_pattern: z.string(),
  credit_note_number_pattern: z.string(),
  number_width: z.number().int(),
  number_reset_yearly: z.boolean(),
  logo: z.string().nullable(),
  show_bam_equivalent: z.boolean(),
  show_payment_reference: z.boolean(),
  payment_terms_days: z.number().int(),
  default_income_column: z.enum(INCOME_COLUMN_VALUES),
  template: z.enum(INVOICE_TEMPLATES),
  accent_color: z.string().nullable(),
  document_language: z.enum(LANGUAGES),
  notes: z.string().nullable(),
  footer: z.string().nullable(),
  place_of_issue: z.string().nullable(),
  valid_without_stamp: z.boolean(),
  non_vat_note: z.string().nullable(),
  treasury_account: z.string().nullable(),
  auto_apply_classes: z.array(z.string()),
  category_extras: z.array(z.string()),
  email_opt_outs: z.array(z.string()),
  /** Always "not in PDV": the MVP does not onboard PDV payers (business 22). */
  pdv_status: z.literal('NOT_IN_PDV'),
  fee_schedule: z.array(SpFeeEntrySchema),
  /** Restricted rows (bank accounts, treasury account, fee) cannot be changed by the viewer (tech spec 90.2). */
  restricted_read_only: z.boolean(),
  version: z.number().int(),
});
export type SpSettings = z.infer<typeof SpSettingsSchema>;

export const SpSettingsFieldsSchema = z.object({
  invoice_number_pattern: z.string().trim().min(1, msg('common.required')).max(60).refine((v) => v.includes('{N}'), msg('settings.err_pattern')),
  proforma_number_pattern: z.string().trim().min(1, msg('common.required')).max(60).refine((v) => v.includes('{N}'), msg('settings.err_pattern')),
  credit_note_number_pattern: z.string().trim().min(1, msg('common.required')).max(60).refine((v) => v.includes('{N}'), msg('settings.err_pattern')),
  number_width: z.number().int().min(1, msg('settings.err_width')).max(9, msg('settings.err_width')),
  number_reset_yearly: z.boolean(),
  /** A small PNG or JPEG as a data URL, or empty to remove it (business 17.2.4). */
  logo: z.string().max(280_000, msg('settings.err_logo')).regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, msg('settings.err_logo')).or(z.literal('')),
  show_bam_equivalent: z.boolean(),
  show_payment_reference: z.boolean(),
  payment_terms_days: z.number().int().min(0, msg('settings.err_terms')).max(365, msg('settings.err_terms')),
  default_income_column: z.enum(INCOME_COLUMN_VALUES),
  template: z.enum(INVOICE_TEMPLATES),
  accent_color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, msg('settings.err_color')).or(z.literal('')),
  document_language: z.enum(LANGUAGES),
  notes: optional(1000),
  footer: optional(500),
  place_of_issue: optional(100),
  valid_without_stamp: z.boolean(),
  non_vat_note: optional(300),
  /** Restricted: only a member of the firm may change it. */
  treasury_account: z.string().trim().max(40),
  auto_apply_classes: z.array(z.enum(AUTO_APPLY_CLASSES)),
  category_extras: z.array(z.string().trim().min(1).max(60)).max(30),
  email_opt_outs: z.array(z.enum(SP_EMAIL_TYPES)),
});
export const SpSettingsFormSchema = SpSettingsFieldsSchema;
export const SpSettingsUpdateSchema = SpSettingsFieldsSchema.partial().extend({ expected_version: z.number().int().min(1) });

export const FeeEntryInputSchema = z.object({ valid_from: isoDate, amount: MoneyInputSchema });

export const spSettingsGet = defineOperation({
  name: 'sp_settings.get', method: 'GET', path: '/sp/:spId/settings', scope: 'sp', permission: 'sp_settings:read',
  params: SpParamsSchema, output: SpSettingsSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const spSettingsUpdate = defineOperation({
  name: 'sp_settings.update', method: 'PUT', path: '/sp/:spId/settings', scope: 'sp', permission: 'sp_settings:write',
  params: SpParamsSchema, body: SpSettingsUpdateSchema, output: SpSettingsSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'READ_ONLY', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_settings.updated'],
});
export const spFeeAdd = defineOperation({
  name: 'sp_fee.add', method: 'POST', path: '/sp/:spId/fee-schedule', scope: 'sp', permission: 'sp_restricted:write',
  params: SpParamsSchema, body: FeeEntryInputSchema, output: SpSettingsSchema, read: false,
  errors: ['VALIDATION_FAILED', 'READ_ONLY', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_fee.added'],
});
export const spFeeRemove = defineOperation({
  name: 'sp_fee.remove', method: 'DELETE', path: '/sp/:spId/fee-schedule/:id', scope: 'sp', permission: 'sp_restricted:write',
  params: SpParamsSchema.extend({ id: IdSchema }), output: SpSettingsSchema, read: false, errors: ['READ_ONLY', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_fee.removed'],
});
