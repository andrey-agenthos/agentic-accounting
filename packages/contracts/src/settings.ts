import { z } from 'zod';
import { INCOME_BOOK_VERSIONS, PDV_STATUSES, TAX_REGIMES } from './books';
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

/** Document languages (invoices, customers, SP settings). */
export const LANGUAGES = ['ba', 'en'] as const;
/** Interface languages of a user account: Bosnian, Serbian Latin and English. */
export const UI_LANGUAGES = ['ba', 'sr', 'en'] as const;
export const THEMES = ['light', 'dark', 'system'] as const;
/** The phrase a user types to confirm deleting their account (business 19.1). */
export const DELETE_CONFIRMATION = 'OBRIŠI';

// ── My account (business 19.1) ──────────────────────────────────────────────────────────────────
export const AccountSchema = z.object({
  id: IdSchema,
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  language: z.enum(UI_LANGUAGES),
  theme: z.enum(THEMES),
});
export type Account = z.infer<typeof AccountSchema>;

export const AccountUpdateSchema = z.object({
  name: z.string().trim().min(1, msg('sp_form.err_name')).max(200).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
});
export const PreferencesSchema = z.object({ language: z.enum(UI_LANGUAGES), theme: z.enum(THEMES) });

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
  /** PNG or JPEG data URL, '' removes it; absent leaves it as it is. */
  logo: z.string().max(280_000, msg('settings.err_logo')).regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, msg('settings.err_logo')).or(z.literal('')).optional(),
  default_fee: MoneyInputSchema.or(z.literal('')).optional(),
  fee_due_day: z.number().int().min(1, msg('settings.err_due_day')).max(28, msg('settings.err_due_day')),
  fee_charge_mode: z.enum(FEE_CHARGE_MODES),
  fee_slip_purpose: optional(200),
  /** Accountants see Naplata for their assigned SPs (business 29.3). Left out: unchanged. */
  fees_accountants_see_collection: z.boolean().optional(),
  /** Income book layout for every SP of the firm (business 26.3). */
  income_book_version: z.enum(INCOME_BOOK_VERSIONS).optional(),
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
  logo: z.string().nullable(),
  default_fee: MoneyStringSchema.nullable(),
  fee_due_day: z.number().int(),
  fee_charge_mode: z.enum(FEE_CHARGE_MODES),
  fee_slip_purpose: z.string().nullable(),
  fees_accountants_see_collection: z.boolean(),
  income_book_version: z.enum(INCOME_BOOK_VERSIONS),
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
/** Domestic = account number in BAM; foreign = IBAN + SWIFT in a foreign currency, optional intermediary bank (business 11.7). */
export const BANK_ACCOUNT_KINDS = ['DOMESTIC', 'FOREIGN'] as const;
export type BankAccountKind = (typeof BANK_ACCOUNT_KINDS)[number];
export const BANK_CURRENCIES = ['BAM', 'EUR', 'USD'] as const;
/** Digits and dashes as printed by banks; stored as digits only. */
const AccountNumberSchema = z.string().trim().regex(/^[\d-]{10,24}$/, msg('settings.err_account_number'));
/** Spaces are dropped and letters upper-cased before the check, so a pasted "BA39 1290 ..." passes. */
const compact = (re: RegExp, key: MessageKey) =>
  z.string().transform((v) => v.replace(/\s+/g, '').toUpperCase()).pipe(z.union([z.literal(''), z.string().regex(re, msg(key))]));
const IbanSchema = compact(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, 'settings.err_iban');
const SwiftSchema = compact(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'settings.err_swift');

const BankAccountFieldsSchema = z.object({
  kind: z.enum(BANK_ACCOUNT_KINDS),
  bank_name: optional(120),
  bank_address: optional(300),
  account_number: AccountNumberSchema.or(z.literal('')).optional(),
  iban: IbanSchema.optional(),
  swift: SwiftSchema.optional(),
  currency: z.enum(BANK_CURRENCIES),
  has_intermediary: z.boolean().optional(),
  intermediary_bank_name: optional(120),
  intermediary_bank_address: optional(300),
  intermediary_swift: SwiftSchema.optional(),
  is_default: z.boolean().optional(),
  is_active: z.boolean().optional(),
});
type BankAccountFields = z.infer<typeof BankAccountFieldsSchema>;

/** The fields each kind requires (business 11.7). */
const refineBankAccount = (v: BankAccountFields, ctx: z.RefinementCtx): void => refineAccount(v, ctx, true);
/**
 * An account added from a statement often has only its number. It can be marked inactive as it is: IBAN and SWIFT are needed
 * only while the account is offered on invoices.
 */
const refineSpBankAccount = (v: BankAccountFields, ctx: z.RefinementCtx): void => refineAccount(v, ctx, v.is_active !== false || !(v.account_number || v.iban));

function refineAccount(v: BankAccountFields, ctx: z.RefinementCtx, complete: boolean): void {
  const need = (field: keyof BankAccountFields) => {
    if (!v[field]) ctx.addIssue({ code: 'custom', path: [field], ...msg('common.required') });
  };
  if (v.kind === 'DOMESTIC') {
    need('account_number');
    if (v.currency !== 'BAM') ctx.addIssue({ code: 'custom', path: ['currency'], ...msg('settings.err_domestic_currency') });
    return;
  }
  if (complete) {
    need('iban');
    need('swift');
  }
  if (v.currency === 'BAM') ctx.addIssue({ code: 'custom', path: ['currency'], ...msg('settings.err_foreign_currency') });
  if (v.has_intermediary) {
    need('intermediary_bank_name');
    need('intermediary_swift');
  }
}

const BankAccountOutputFields = {
  id: IdSchema,
  kind: z.enum(BANK_ACCOUNT_KINDS),
  bank_name: z.string().nullable(),
  bank_address: z.string().nullable(),
  account_number: z.string().nullable(),
  iban: z.string().nullable(),
  swift: z.string().nullable(),
  currency: z.enum(BANK_CURRENCIES),
  intermediary_bank_name: z.string().nullable(),
  intermediary_bank_address: z.string().nullable(),
  intermediary_swift: z.string().nullable(),
  is_default: z.boolean(),
  is_active: z.boolean(),
  version: z.number().int(),
};
const Versioned = { expected_version: z.number().int().min(1) };

export const FirmBankAccountInputSchema = BankAccountFieldsSchema.superRefine(refineBankAccount);
const FirmBankAccountUpdateSchema = BankAccountFieldsSchema.extend(Versioned).superRefine(refineBankAccount);
export const FirmBankAccountSchema = z.object(BankAccountOutputFields);
export type FirmBankAccount = z.infer<typeof FirmBankAccountSchema>;
const FirmBankParams = z.object({ id: IdSchema });

export const firmBankAccountsList = defineOperation({
  name: 'firm_bank_accounts.list', method: 'GET', path: '/firm/bank-accounts', scope: 'firm', permission: 'firm_settings:read',
  output: z.object({ rows: z.array(FirmBankAccountSchema) }), read: true, errors: ['FORBIDDEN'],
});
export const firmBankAccountsCreate = defineOperation({
  name: 'firm_bank_accounts.create', method: 'POST', path: '/firm/bank-accounts', scope: 'firm', permission: 'firm_settings:write',
  body: FirmBankAccountInputSchema, output: FirmBankAccountSchema, read: false, errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'BANK_ACCOUNT_DUPLICATE', 'READ_ONLY', 'FORBIDDEN'],
  events: ['firm_bank_account.created'],
});
export const firmBankAccountsUpdate = defineOperation({
  name: 'firm_bank_accounts.update', method: 'PUT', path: '/firm/bank-accounts/:id', scope: 'firm', permission: 'firm_settings:write',
  params: FirmBankParams, body: FirmBankAccountUpdateSchema, output: FirmBankAccountSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'BANK_ACCOUNT_DUPLICATE', 'NOT_FOUND', 'READ_ONLY', 'FORBIDDEN'], events: ['firm_bank_account.updated'],
});
export const firmBankAccountsDelete = defineOperation({
  name: 'firm_bank_accounts.delete', method: 'DELETE', path: '/firm/bank-accounts/:id', scope: 'firm', permission: 'firm_settings:write',
  params: FirmBankParams, output: OkSchema, read: false, errors: ['NOT_FOUND', 'READ_ONLY', 'FORBIDDEN'], events: ['firm_bank_account.deleted'],
});

export const SpBankAccountInputSchema = BankAccountFieldsSchema.superRefine(refineSpBankAccount);
const SpBankAccountUpdateSchema = BankAccountFieldsSchema.extend(Versioned).superRefine(refineSpBankAccount);
export const SpBankAccountSchema = z.object({ ...BankAccountOutputFields, origin: z.enum(['MANUAL', 'STATEMENT']) });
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
  params: SpBankParams, body: SpBankAccountUpdateSchema, output: SpBankAccountSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'BANK_ACCOUNT_DUPLICATE', 'READ_ONLY', 'NOT_FOUND', 'FORBIDDEN'], events: ['bank_account.updated'],
});
/** `params` of `BANK_ACCOUNT_IN_USE`: what still uses the account, and the numbers as its statements print them (to open just those). */
export const BankAccountUseSchema = z.object({ statements: z.number().int(), invoices: z.number().int(), statement_accounts: z.array(z.string()) });
export type BankAccountUse = z.infer<typeof BankAccountUseSchema>;

/** Deletes an SP account; one that a statement or an issued document uses is refused with `BankAccountUse` (business 19.3). */
export const spBankAccountsDelete = defineOperation({
  name: 'sp_bank_accounts.delete', method: 'DELETE', path: '/sp/:spId/bank-accounts/:id', scope: 'sp', permission: 'sp_restricted:write',
  params: SpBankParams, output: OkSchema, read: false, errors: ['BANK_ACCOUNT_IN_USE', 'NOT_FOUND', 'READ_ONLY', 'FORBIDDEN'], events: ['bank_account.deleted'],
});

// ── SP settings (business 19.3) ─────────────────────────────────────────────────────────────────
export const INCOME_COLUMN_VALUES = ['services', 'goods', 'products', 'other'] as const;
export const INVOICE_TEMPLATES = ['classic', 'modern'] as const;
export type InvoiceTemplate = (typeof INVOICE_TEMPLATES)[number];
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
  /** The two flags of business 26.1, read-only here: changed by `sps.set_category` with a start date. */
  tax_regime: z.enum(TAX_REGIMES),
  pdv_status: z.enum(PDV_STATUSES),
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
export const spFeeUpdate = defineOperation({
  name: 'sp_fee.update', method: 'PUT', path: '/sp/:spId/fee-schedule/:id', scope: 'sp', permission: 'sp_restricted:write',
  params: SpParamsSchema.extend({ id: IdSchema }), body: FeeEntryInputSchema, output: SpSettingsSchema, read: false,
  errors: ['VALIDATION_FAILED', 'READ_ONLY', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_fee.updated'],
});
export const spFeeRemove = defineOperation({
  name: 'sp_fee.remove', method: 'DELETE', path: '/sp/:spId/fee-schedule/:id', scope: 'sp', permission: 'sp_restricted:write',
  params: SpParamsSchema.extend({ id: IdSchema }), output: SpSettingsSchema, read: false, errors: ['READ_ONLY', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp_fee.removed'],
});
