import type { FirmBankAccount, FirmSettings, SpBankAccount, SpSettings } from '@sp/contracts';
import type { schema } from '@sp/db';

type FirmRow = typeof schema.firmSettings.$inferSelect;
type SpRow = typeof schema.spSettings.$inferSelect;

export const blank = (v: string | undefined | null): string | null => (v === undefined || v === null || v.trim() === '' ? null : v.trim());
export const digits = (v: string): string => v.replace(/\D/g, '');

export function toFirmSettings(name: string, r: FirmRow): FirmSettings {
  return {
    name, jib: r.jib, address: r.address, city: r.city, municipality: r.municipality, email: r.email, phone: r.phone, license_number: r.licenseNumber, logo: r.logo,
    default_fee: r.defaultFee, fee_due_day: r.feeDueDay, fee_charge_mode: r.feeChargeMode as FirmSettings['fee_charge_mode'],
    fee_slip_purpose: r.feeSlipPurpose, fees_accountants_see_collection: r.feesAccountantsSeeCollection, income_book_version: r.incomeBookVersion as FirmSettings["income_book_version"], closed_at: r.closedAt?.toISOString() ?? null, purge_after: r.purgeAfter?.toISOString() ?? null, version: r.version,
  };
}

type AccountRow = typeof schema.firmBankAccount.$inferSelect | typeof schema.bankAccount.$inferSelect;

/** The fields both account tables share (business 11.7). */
const accountFields = (r: AccountRow) => ({
  id: r.id, kind: r.kind as FirmBankAccount['kind'], bank_name: r.bankName, bank_address: r.bankAddress, account_number: r.accountNumber, iban: r.iban,
  swift: r.swift, currency: r.currency.trim() as FirmBankAccount['currency'], intermediary_bank_name: r.intermediaryBankName,
  intermediary_bank_address: r.intermediaryBankAddress, intermediary_swift: r.intermediarySwift, is_default: r.isDefault, is_active: r.isActive, version: r.version,
});

export const toFirmAccount = (r: typeof schema.firmBankAccount.$inferSelect): FirmBankAccount => accountFields(r);

export const toSpAccount = (r: typeof schema.bankAccount.$inferSelect): SpBankAccount => ({ ...accountFields(r), origin: r.origin as SpBankAccount['origin'] });

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function toSpSettings(
  r: SpRow, fees: { id: string; validFrom: string; amount: string }[], restrictedReadOnly: boolean,
  flags: Pick<SpSettings, 'tax_regime' | 'pdv_status'>,
): SpSettings {
  return {
    sp_id: r.spId, invoice_number_pattern: r.invoiceNumberPattern, proforma_number_pattern: r.proformaNumberPattern,
    credit_note_number_pattern: r.creditNoteNumberPattern, number_width: r.numberWidth, number_reset_yearly: r.numberResetYearly, logo: r.logo,
    show_bam_equivalent: r.showBamEquivalent, show_payment_reference: r.showPaymentReference, payment_terms_days: r.paymentTermsDays,
    default_income_column: r.defaultIncomeColumn as SpSettings['default_income_column'], template: r.template as SpSettings['template'],
    accent_color: r.accentColor, document_language: r.documentLanguage as SpSettings['document_language'], notes: r.notes, footer: r.footer,
    place_of_issue: r.placeOfIssue, valid_without_stamp: r.validWithoutStamp, non_vat_note: r.nonVatNote, treasury_account: r.treasuryAccount,
    auto_apply_classes: strings(r.autoApplyClasses), category_extras: strings(r.categoryExtras), email_opt_outs: strings(r.emailOptOuts),
    tax_regime: flags.tax_regime, pdv_status: flags.pdv_status, fee_schedule: fees.map((f) => ({ id: f.id, valid_from: f.validFrom, amount: f.amount })),
    restricted_read_only: restrictedReadOnly, version: r.version,
  };
}
