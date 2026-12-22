import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, can,
  type FirmBankAccount, type FirmSettings, type SpBankAccount, type SpSettings,
} from '@sp/contracts';
import { parseMoneyInput } from '@sp/domain';
import { sql } from '@sp/db';
import type { z } from 'zod';
import type {
  FeeEntryInputSchema, FirmBankAccountInputSchema, FirmSettingsUpdateSchema, SpBankAccountInputSchema, SpSettingsUpdateSchema,
} from '@sp/contracts';
import { sarajevoToday } from '../config/today';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { blank, digits, toFirmAccount, toFirmSettings, toSpAccount, toSpSettings } from './settings.mappers';
import { SettingsRepository } from './settings.repository';

type FirmUpdate = z.infer<typeof FirmSettingsUpdateSchema>;
type FirmAccountInput = z.infer<typeof FirmBankAccountInputSchema>;
type SpAccountInput = z.infer<typeof SpBankAccountInputSchema>;
type SpUpdate = z.infer<typeof SpSettingsUpdateSchema>;

const fieldError = (field: string, key: string) => new AppError('VALIDATION_FAILED', undefined, { [field]: key });

function accountNumber(raw: string): string {
  const d = digits(raw);
  if (d.length < 10 || d.length > 20) throw fieldError('account_number', 'settings.err_account_number');
  return d;
}

/**
 * The stored columns of a firm or SP account (business 11.7): a domestic account keeps only its number; a foreign one its IBAN,
 * SWIFT, bank address, optional local number and the intermediary bank when ticked. Fields of the other kind are cleared.
 */
function accountColumns(input: FirmAccountInput | SpAccountInput) {
  const foreign = input.kind === 'FOREIGN';
  const raw = blank(input.account_number);
  const number = raw === null ? null : accountNumber(raw);
  if (!foreign && number === null) throw fieldError('account_number', 'common.required');
  const iban = foreign ? blank(input.iban) : null;
  const swift = foreign ? blank(input.swift) : null;
  // The contract lets only an inactive SP account stay incomplete (one a statement brought in with just its number).
  const complete = foreign && !(input.is_active === false && (iban || number));
  if (complete && !iban) throw fieldError('iban', 'common.required');
  if (complete && !swift) throw fieldError('swift', 'common.required');
  const intermediary = foreign && (input.has_intermediary ?? !!(blank(input.intermediary_bank_name) || blank(input.intermediary_swift)));
  return {
    kind: input.kind, bankName: blank(input.bank_name), bankAddress: foreign ? blank(input.bank_address) : null, accountNumber: number, iban, swift,
    currency: input.currency,
    intermediaryBankName: intermediary ? blank(input.intermediary_bank_name) : null,
    intermediaryBankAddress: intermediary ? blank(input.intermediary_bank_address) : null,
    intermediarySwift: intermediary ? blank(input.intermediary_swift) : null,
  };
}

/** Firm settings, the firm's fee accounts and the SP's settings, bank accounts and fee schedule (business 19.2, 19.3). */
@Injectable()
export class SettingsService {
  constructor(@Inject(SettingsRepository) private readonly repo: SettingsRepository) {}

  // ── firm ────────────────────────────────────────────────────────────────────────────────────
  async getFirm(ctx: ScopedContext): Promise<FirmSettings> {
    const row = await this.repo.firmSettings(ctx.tx, ctx.firmId, ctx.actor.id);
    return toFirmSettings(await this.repo.firmName(ctx.tx, ctx.firmId), row);
  }

  async updateFirm(ctx: ScopedContext, input: FirmUpdate): Promise<FirmSettings> {
    const before = await this.getFirm(ctx);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    const fee = blank(input.default_fee);
    const ok = await this.repo.updateFirmSettings(ctx.tx, ctx.firmId, input.expected_version, ctx.actor.id, {
      jib: blank(input.jib), address: blank(input.address), city: blank(input.city), municipality: blank(input.municipality),
      email: blank(input.email)?.toLowerCase() ?? null, phone: blank(input.phone), licenseNumber: blank(input.license_number),
      defaultFee: fee === null ? null : (parseMoneyInput(fee) ?? null), feeDueDay: input.fee_due_day, feeChargeMode: input.fee_charge_mode,
      feeSlipPurpose: blank(input.fee_slip_purpose),
      ...(input.logo === undefined ? {} : { logo: blank(input.logo) }),
      ...(input.fees_accountants_see_collection === undefined ? {} : { feesAccountantsSeeCollection: input.fees_accountants_see_collection }),
      ...(input.income_book_version ? { incomeBookVersion: input.income_book_version } : {}),
    }, input.name.trim());
    if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.getFirm(ctx) });
    const after = await this.getFirm(ctx);
    await recordAudit(ctx.tx, ctx, { action: 'firm_settings.updated', entity: 'firm_settings', entityId: ctx.firmId, before, after });
    return after;
  }

  async listFirmAccounts(ctx: ScopedContext): Promise<{ rows: FirmBankAccount[] }> {
    return { rows: (await this.repo.firmAccounts(ctx.tx)).map(toFirmAccount) };
  }

  async createFirmAccount(ctx: ScopedContext, input: FirmAccountInput): Promise<FirmBankAccount> {
    const cols = accountColumns(input);
    if (await this.repo.firmAccountTaken(ctx.tx, { number: cols.accountNumber, iban: cols.iban })) throw new AppError('BANK_ACCOUNT_DUPLICATE');
    const isActive = input.is_active ?? true;
    const isDefault = isActive && (input.is_default ?? (await this.repo.firmAccounts(ctx.tx)).every((a) => !a.isDefault));
    if (isDefault) await this.repo.clearFirmDefault(ctx.tx);
    const id = await this.repo.insertFirmAccount(ctx.tx, {
      firmId: ctx.firmId, ...cols, isDefault, isActive,
      createdBy: ctx.actor.id, updatedBy: ctx.actor.id,
    });
    const after = toFirmAccount((await this.repo.firmAccount(ctx.tx, id))!);
    await recordAudit(ctx.tx, ctx, { action: 'firm_bank_account.created', entity: 'firm_bank_account', entityId: id, after });
    return after;
  }

  async updateFirmAccount(ctx: ScopedContext, id: string, input: FirmAccountInput & { expected_version: number }): Promise<FirmBankAccount> {
    const row = await this.repo.firmAccount(ctx.tx, id);
    if (!row) throw new AppError('NOT_FOUND');
    if (row.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: toFirmAccount(row) });
    const cols = accountColumns(input);
    if (await this.repo.firmAccountTaken(ctx.tx, { number: cols.accountNumber, iban: cols.iban }, id)) throw new AppError('BANK_ACCOUNT_DUPLICATE');
    const isActive = input.is_active ?? row.isActive;
    const isDefault = isActive && (input.is_default ?? row.isDefault);
    if (isDefault) await this.repo.clearFirmDefault(ctx.tx);
    const ok = await this.repo.updateFirmAccount(ctx.tx, id, input.expected_version, ctx.actor.id, {
      ...cols, isDefault, isActive,
    });
    if (!ok) throw new AppError('VERSION_CONFLICT');
    const after = toFirmAccount((await this.repo.firmAccount(ctx.tx, id))!);
    await recordAudit(ctx.tx, ctx, { action: 'firm_bank_account.updated', entity: 'firm_bank_account', entityId: id, before: toFirmAccount(row), after });
    return after;
  }

  async deleteFirmAccount(ctx: ScopedContext, id: string): Promise<void> {
    const row = await this.repo.firmAccount(ctx.tx, id);
    if (!row) throw new AppError('NOT_FOUND');
    await this.repo.deleteFirmAccount(ctx.tx, id);
    await recordAudit(ctx.tx, ctx, { action: 'firm_bank_account.deleted', entity: 'firm_bank_account', entityId: id, before: toFirmAccount(row) });
  }

  // ── SP settings ─────────────────────────────────────────────────────────────────────────────
  /** Creates the SP's settings row with defaults if it does not exist yet. */
  async ensureSp(ctx: ScopedContext, spId: string): Promise<void> {
    await this.repo.spSettings(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id });
  }

  async getSp(ctx: ScopedContext, spId: string): Promise<SpSettings> {
    const row = await this.repo.spSettings(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id });
    const fees = await this.repo.feeSchedule(ctx.tx, spId);
    const flags = (await ctx.tx.execute(sql`SELECT tax_regime, pdv_status FROM sp WHERE id = ${spId}`)).rows[0] as { tax_regime: SpSettings['tax_regime']; pdv_status: SpSettings['pdv_status'] };
    return toSpSettings(row, fees, !can(ctx.role, 'sp_restricted:write'), flags);
  }

  async updateSp(ctx: ScopedContext, spId: string, input: SpUpdate): Promise<SpSettings> {
    const before = await this.getSp(ctx, spId);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    // Restricted row (tech spec 90.2): the SP's own user may read the treasury account but not change it.
    const treasury = input.treasury_account === undefined ? undefined : blank(input.treasury_account);
    if (treasury !== undefined && treasury !== before.treasury_account && !can(ctx.role, 'sp_restricted:write')) throw new AppError('FORBIDDEN');
    const values: Parameters<SettingsRepository['updateSpSettings']>[4] = {};
    const put = <K extends keyof typeof values>(k: K, v: (typeof values)[K] | undefined) => { if (v !== undefined) values[k] = v; };
    put('invoiceNumberPattern', input.invoice_number_pattern?.trim());
    put('proformaNumberPattern', input.proforma_number_pattern?.trim());
    put('creditNoteNumberPattern', input.credit_note_number_pattern?.trim());
    put('numberWidth', input.number_width);
    put('numberResetYearly', input.number_reset_yearly);
    put('logo', input.logo === undefined ? undefined : blank(input.logo));
    put('showBamEquivalent', input.show_bam_equivalent);
    put('showPaymentReference', input.show_payment_reference);
    put('paymentTermsDays', input.payment_terms_days);
    put('defaultIncomeColumn', input.default_income_column);
    put('template', input.template);
    put('accentColor', input.accent_color === undefined ? undefined : blank(input.accent_color));
    put('documentLanguage', input.document_language);
    put('notes', input.notes === undefined ? undefined : blank(input.notes));
    put('footer', input.footer === undefined ? undefined : blank(input.footer));
    put('placeOfIssue', input.place_of_issue === undefined ? undefined : blank(input.place_of_issue));
    put('validWithoutStamp', input.valid_without_stamp);
    put('nonVatNote', input.non_vat_note === undefined ? undefined : blank(input.non_vat_note));
    put('treasuryAccount', treasury);
    put('autoApplyClasses', input.auto_apply_classes === undefined ? undefined : [...new Set(input.auto_apply_classes)]);
    put('categoryExtras', input.category_extras === undefined ? undefined : [...new Set(input.category_extras.map((c) => c.trim()))]);
    put('emailOptOuts', input.email_opt_outs === undefined ? undefined : [...new Set(input.email_opt_outs)]);
    const ok = await this.repo.updateSpSettings(ctx.tx, spId, input.expected_version, ctx.actor.id, values);
    if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.getSp(ctx, spId) });
    const after = await this.getSp(ctx, spId);
    await recordAudit(ctx.tx, ctx, { action: 'sp_settings.updated', entity: 'sp_settings', entityId: spId, spId, before, after });
    return after;
  }

  async addFee(ctx: ScopedContext, spId: string, input: z.infer<typeof FeeEntryInputSchema>): Promise<SpSettings> {
    const amount = parseMoneyInput(input.amount);
    if (!amount) throw fieldError('amount', 'settings.err_money');
    await this.repo.spSettings(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id });
    const id = await this.repo.upsertFee(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, input.valid_from, amount);
    await this.repo.syncCurrentFee(ctx.tx, spId, sarajevoToday());
    await recordAudit(ctx.tx, ctx, { action: 'sp_fee.added', entity: 'sp_fee_schedule', entityId: id, spId, after: { valid_from: input.valid_from, amount } });
    return this.getSp(ctx, spId);
  }

  /** Corrects one entry of the fee schedule; another entry from the same date is a field error, not a silent merge. */
  async updateFee(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof FeeEntryInputSchema>): Promise<SpSettings> {
    const row = await this.repo.feeEntry(ctx.tx, spId, id);
    if (!row) throw new AppError('NOT_FOUND');
    const amount = parseMoneyInput(input.amount);
    if (!amount) throw fieldError('amount', 'settings.err_money');
    const clash = (await this.repo.feeSchedule(ctx.tx, spId)).some((f) => f.id !== id && f.validFrom === input.valid_from);
    if (clash) throw fieldError('valid_from', 'settings.err_fee_date_taken');
    await this.repo.updateFee(ctx.tx, { spId, actorId: ctx.actor.id }, id, input.valid_from, amount);
    await this.repo.syncCurrentFee(ctx.tx, spId, sarajevoToday());
    await recordAudit(ctx.tx, ctx, {
      action: 'sp_fee.updated', entity: 'sp_fee_schedule', entityId: id, spId,
      before: { valid_from: row.validFrom, amount: row.amount }, after: { valid_from: input.valid_from, amount },
    });
    return this.getSp(ctx, spId);
  }

  async removeFee(ctx: ScopedContext, spId: string, id: string): Promise<SpSettings> {
    const row = await this.repo.feeEntry(ctx.tx, spId, id);
    if (!row) throw new AppError('NOT_FOUND');
    await this.repo.deleteFee(ctx.tx, spId, id);
    await this.repo.syncCurrentFee(ctx.tx, spId, sarajevoToday());
    await recordAudit(ctx.tx, ctx, { action: 'sp_fee.removed', entity: 'sp_fee_schedule', entityId: id, spId, before: { valid_from: row.validFrom, amount: row.amount } });
    return this.getSp(ctx, spId);
  }

  // ── SP bank accounts ────────────────────────────────────────────────────────────────────────
  async listSpAccounts(ctx: ScopedContext, spId: string): Promise<{ rows: SpBankAccount[] }> {
    return { rows: (await this.repo.spAccounts(ctx.tx, spId)).map(toSpAccount) };
  }

  async createSpAccount(ctx: ScopedContext, spId: string, input: SpAccountInput): Promise<SpBankAccount> {
    const cols = accountColumns(input);
    if (await this.repo.spAccountTaken(ctx.tx, spId, { number: cols.accountNumber, iban: cols.iban }, cols.currency)) throw new AppError('BANK_ACCOUNT_DUPLICATE');
    const isActive = input.is_active ?? true;
    const isDefault = isActive && (input.is_default ?? (await this.repo.spAccounts(ctx.tx, spId)).every((a) => !a.isDefault));
    if (isDefault) await this.repo.clearSpDefault(ctx.tx, spId);
    const id = await this.repo.insertSpAccount(ctx.tx, {
      firmId: ctx.firmId, spId, ...cols,
      isDefault, isActive, origin: 'MANUAL', createdBy: ctx.actor.id, updatedBy: ctx.actor.id,
    });
    const after = toSpAccount((await this.repo.spAccount(ctx.tx, spId, id))!);
    await recordAudit(ctx.tx, ctx, { action: 'bank_account.created', entity: 'bank_account', entityId: id, spId, after });
    return after;
  }

  /** Only live use keeps an account: a statement that is not deleted or a document that was issued. The error says how many of each. */
  async deleteSpAccount(ctx: ScopedContext, spId: string, id: string): Promise<void> {
    const row = await this.repo.spAccount(ctx.tx, spId, id);
    if (!row) throw new AppError('NOT_FOUND');
    await this.repo.lockSpAccount(ctx.tx, spId, id);
    const use = await this.repo.spAccountUse(ctx.tx, spId, id);
    if (use.statements > 0 || use.invoices > 0) throw new AppError('BANK_ACCOUNT_IN_USE', use);
    await this.repo.releaseSpAccount(ctx.tx, spId, id);
    await this.repo.deleteSpAccount(ctx.tx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'bank_account.deleted', entity: 'bank_account', entityId: id, spId, before: toSpAccount(row) });
  }

  async updateSpAccount(ctx: ScopedContext, spId: string, id: string, input: SpAccountInput & { expected_version: number }): Promise<SpBankAccount> {
    const row = await this.repo.spAccount(ctx.tx, spId, id);
    if (!row) throw new AppError('NOT_FOUND');
    if (row.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: toSpAccount(row) });
    const cols = accountColumns(input);
    if (await this.repo.spAccountTaken(ctx.tx, spId, { number: cols.accountNumber, iban: cols.iban }, cols.currency, id)) throw new AppError('BANK_ACCOUNT_DUPLICATE');
    const isActive = input.is_active ?? row.isActive;
    const isDefault = isActive && (input.is_default ?? row.isDefault);
    if (isDefault) await this.repo.clearSpDefault(ctx.tx, spId);
    const ok = await this.repo.updateSpAccount(ctx.tx, spId, id, input.expected_version, ctx.actor.id, {
      ...cols, isDefault, isActive,
    });
    if (!ok) throw new AppError('VERSION_CONFLICT');
    const after = toSpAccount((await this.repo.spAccount(ctx.tx, spId, id))!);
    await recordAudit(ctx.tx, ctx, { action: 'bank_account.updated', entity: 'bank_account', entityId: id, spId, before: toSpAccount(row), after });
    return after;
  }
}
