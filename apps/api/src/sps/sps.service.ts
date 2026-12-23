import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, isValidCategory, type ListInput, type ListOutput, type SpCategoryChange, type SpFields, type SpRegimePeriod, type SpRow, type SpUserInfo,
} from '@sp/contracts';
import type { Tx } from '@sp/db';
import { BillingService } from '../billing/billing.service';
import { InvitationsService } from '../invitations/invitations.service';
import { LocationsRepository } from '../locations/locations.repository';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { TaxesService } from '../taxes/service/taxes.service';
import { SP_ACTIVATION, type SpActivation } from './ports';
import { SpsRepository, type SpWrite } from './sps.repository';

const blank = (v: string | undefined): string | null | undefined => (v === undefined ? undefined : v.trim() === '' ? null : v.trim());

/** "1500", "1.500,5" style input is not accepted: a plain decimal with `.` or `,`; stored with two decimals. */
export function normalizeFee(v: string): string {
  const [whole = '0', frac = ''] = v.trim().replace(',', '.').split('.');
  return `${whole.replace(/^0+(?=\d)/, '')}.${frac.padEnd(2, '0').slice(0, 2)}`;
}

/** Input to columns. `undefined` leaves a column alone (autosave sends only what changed); an empty string clears it. */
export function toWrite(input: SpFields): SpWrite {
  const out: SpWrite = {};
  const put = <K extends keyof SpWrite>(key: K, value: SpWrite[K] | undefined) => { if (value !== undefined) out[key] = value; };
  put('name', input.name?.trim());
  put('jib', blank(input.jib));
  put('activityCode', blank(input.activity_code));
  put('activityType', input.activity_type);
  put('registrationDate', input.registration_date);
  put('municipality', blank(input.municipality));
  put('address', blank(input.address));
  put('city', blank(input.city));
  put('postalCode', blank(input.postal_code));
  // The two flags of business 26.1; `small_entrepreneur` is derived from the category (R-26.1.4).
  put('taxRegime', input.tax_regime);
  if (input.tax_regime !== undefined) put('smallEntrepreneur', input.tax_regime === 'SMALL_LUMP_SUM');
  put('pdvStatus', input.pdv_status);
  if (input.pdv_status === 'NOT_IN_PDV') put('pdvNumber', null);
  else put('pdvNumber', blank(input.pdv_number));
  put('ownerName', input.owner_name?.trim());
  put('jmbg', input.jmbg);
  put('contactEmail', input.contact_email?.toLowerCase());
  put('secondEmail', input.second_email?.toLowerCase());
  put('phone', blank(input.phone));
  put('homeAddress', blank(input.home_address));
  put('monthlyFee', input.monthly_fee === undefined ? undefined : normalizeFee(input.monthly_fee));
  return out;
}

@Injectable()
export class SpsService {
  constructor(
    @Inject(SpsRepository) private readonly repo: SpsRepository,
    @Inject(InvitationsService) private readonly invitations: InvitationsService,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(LocationsRepository) private readonly locations: LocationsRepository,
    @Inject(SP_ACTIVATION) private readonly activation: SpActivation,
    @Inject(TaxesService) private readonly taxes: TaxesService,
  ) {}

  /**
   * A picked municipality sets the id and the text printed on forms ("014 Banja Luka"); free text alone detaches the id,
   * so the two never disagree. Only a municipality of a live location can be picked.
   */
  private async withMunicipality(ctx: ScopedContext, input: SpFields, values: SpWrite): Promise<SpWrite> {
    if (input.municipality_id !== undefined) {
      const [m] = await this.locations.municipalities(ctx.tx, input.municipality_id);
      if (!m) throw new AppError('VALIDATION_FAILED', undefined, { municipality_id: 'common.required' });
      return { ...values, municipalityId: m.id, municipality: `${m.code} ${m.name}` };
    }
    return values.municipality !== undefined ? { ...values, municipalityId: null } : values;
  }

  list(ctx: ScopedContext, input: ListInput): Promise<ListOutput<SpRow>> {
    return this.repo.list(ctx.tx, { role: ctx.role, userId: ctx.user.id }, input);
  }

  async get(ctx: ScopedContext, id: string): Promise<SpRow> {
    const row = await this.repo.find(ctx.tx, id);
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  /** A new SP starts as a DRAFT and is assigned to its creator (business 1.4, 5.3 step 4). */
  async create(ctx: ScopedContext, input: SpFields & { name: string }): Promise<SpRow> {
    // Business 19.4: on the trial, the fourth SP asks to subscribe first.
    await this.billing.assertCanAddSp(ctx.tx, ctx.firmId);
    const values = await this.withMunicipality(ctx, input, toWrite(input));
    if (values.jib) await this.assertJibFree(ctx, values.jib);
    const id = await this.repo.insert(ctx.tx, { firmId: ctx.firmId, actorId: ctx.user.id }, { ...values, name: input.name.trim() });
    await this.repo.assign(ctx.tx, { firmId: ctx.firmId, actorId: ctx.user.id }, id, ctx.user.id);
    await this.syncDraftPeriods(ctx, await this.get(ctx, id), input.pdv_from);
    const after = await this.get(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: 'sp.created', entity: 'sp', entityId: id, spId: id, after });
    return after;
  }

  async update(ctx: ScopedContext, id: string, input: SpFields & { expected_version: number }): Promise<SpRow> {
    const before = await this.get(ctx, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    const values = await this.withMunicipality(ctx, input, toWrite(input));
    if (values.jib && values.jib !== before.jib) await this.assertJibFree(ctx, values.jib, id);
    const flagsChange = (values.taxRegime !== undefined && values.taxRegime !== before.tax_regime) || (values.pdvStatus !== undefined && values.pdvStatus !== before.pdv_status);
    // After activation the flags change only with a date (`sps.set_category`, R-26.1.2), never by a plain edit.
    if (flagsChange && before.status !== 'DRAFT') throw new AppError('INVALID_STATE');
    assertCategory({ tax_regime: input.tax_regime ?? before.tax_regime, pdv_status: input.pdv_status ?? before.pdv_status });
    await this.write(ctx, id, input.expected_version, values);
    if (before.status === 'DRAFT') await this.syncDraftPeriods(ctx, await this.get(ctx, id), input.pdv_from);
    const after = await this.get(ctx, id);
    // What contributions and income tax were waiting for, or are calculated from (business 05 step 1, 15.2).
    // A draft is still being typed: it waits for the activation.
    const ready = (sp: SpRow) => !!sp.registration_date && !!sp.activity_type;
    if (after.status !== 'DRAFT' && ready(after) && !ready(before)) await this.taxes.recalculateAll(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: 'sp.updated', entity: 'sp', entityId: id, spId: id, before, after });
    return after;
  }

  async activate(ctx: ScopedContext, id: string, expectedVersion: number): Promise<SpRow> {
    const before = await this.get(ctx, id);
    if (before.version !== expectedVersion) throw new AppError('VERSION_CONFLICT', { current: before });
    if (before.status !== 'DRAFT') throw new AppError('INVALID_STATE');
    if (before.missing.length > 0) throw new AppError('SP_INCOMPLETE', { missing: before.missing });
    await this.write(ctx, id, expectedVersion, { status: 'ACTIVE' });
    await this.activation.afterActivated(ctx.tx, { firmId: ctx.firmId, actorId: ctx.user.id, spId: id, registrationDate: before.registration_date });
    // Statements that came in while the SP was a draft: their months get obligations now.
    await this.taxes.recalculateAll(ctx, id);
    const after = await this.get(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: 'sp.activated', entity: 'sp', entityId: id, spId: id, before, after });
    return after;
  }

  /**
   * A draft's history is what the wizard says: one period from the registration day, or two when the SP entered
   * PDV later than it registered (business 26.1).
   */
  private async syncDraftPeriods(ctx: ScopedContext, sp: SpRow, pdvFrom: string | undefined): Promise<void> {
    const start = sp.registration_date ?? new Date().toISOString().slice(0, 10);
    const from = pdvFrom ?? sp.pdv_from ?? start;
    const base = { tax_regime: sp.tax_regime, pdv_number: null };
    const rows: Omit<SpRegimePeriod, 'valid_to'>[] = sp.pdv_status === 'IN_PDV' && from > start
      ? [{ ...base, pdv_status: 'NOT_IN_PDV', valid_from: start }, { ...base, pdv_status: 'IN_PDV', pdv_number: sp.pdv_number, valid_from: from }]
      : [{ ...base, pdv_status: sp.pdv_status, pdv_number: sp.pdv_number, valid_from: start }];
    await this.repo.replacePeriods(ctx.tx, { firmId: ctx.firmId, actorId: ctx.user.id }, sp.id, rows);
  }

  /** A dated change of the category or PDV status of an SP (business 26.1, R-26.1.2). */
  async setCategory(ctx: ScopedContext, id: string, input: SpCategoryChange): Promise<SpRow> {
    const before = await this.get(ctx, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    assertCategory(input);
    const history = await this.repo.periods(ctx.tx, id);
    const first = history[0]?.valid_from;
    if (first && input.valid_from < first) throw new AppError('VALIDATION_FAILED', undefined, { valid_from: 'sp_form.err_date' });
    const pdvNumber = input.pdv_status === 'IN_PDV' ? (input.pdv_number ?? before.pdv_number) : null;
    await this.repo.addPeriod(ctx.tx, { firmId: ctx.firmId, actorId: ctx.user.id }, id, { tax_regime: input.tax_regime, pdv_status: input.pdv_status, pdv_number: pdvNumber, valid_from: input.valid_from });
    // The SP row mirrors the latest period: the state the accountant set (calculations read the period of each month).
    await this.write(ctx, id, input.expected_version, { taxRegime: input.tax_regime, smallEntrepreneur: input.tax_regime === 'SMALL_LUMP_SUM', pdvStatus: input.pdv_status, pdvNumber });
    const after = await this.get(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: 'sp.category_changed', entity: 'sp', entityId: id, spId: id, before: { tax_regime: before.tax_regime, pdv_status: before.pdv_status }, after: { ...input } });
    return after;
  }

  async categoryHistory(ctx: ScopedContext, id: string): Promise<{ items: SpRegimePeriod[] }> {
    await this.get(ctx, id);
    return { items: await this.repo.periods(ctx.tx, id) };
  }

  /** Only an unfinished draft goes away; an SP that was ever active is ended, never deleted (business 5.5). */
  async deleteDraft(ctx: ScopedContext, id: string): Promise<void> {
    const before = await this.get(ctx, id);
    if (before.status !== 'DRAFT' || before.user.state === 'ACTIVE' || before.user.state === 'DISABLED') throw new AppError('INVALID_STATE');
    await this.repo.removeDraft(ctx.tx, id);
    await recordAudit(ctx.tx, ctx, { action: 'sp.deleted', entity: 'sp', entityId: id, spId: null, before });
  }

  // ── SP user ──────────────────────────────────────────────────────────────────────────────────

  async inviteUser(ctx: ScopedContext, spId: string, email: string): Promise<SpUserInfo> {
    const sp = await this.get(ctx, spId);
    if (sp.user.state !== 'NOT_INVITED') throw new AppError('SP_USER_EXISTS');
    const inv = await this.invitations.issue(ctx, { kind: 'SP_USER', email, spId, spName: sp.name });
    await recordAudit(ctx.tx, ctx, { action: 'sp_user.invited', entity: 'invitation', entityId: inv.id, spId, after: { email: inv.email } });
    return this.repo.userInfo(ctx.tx, spId);
  }

  async resendInvitation(ctx: ScopedContext, spId: string): Promise<SpUserInfo> {
    const sp = await this.get(ctx, spId);
    const pending = await this.invitations.findPending(ctx.tx, { spId, kind: 'SP_USER' });
    if (!pending) throw new AppError('INVALID_STATE');
    const inv = await this.invitations.reissue(ctx, pending, sp.name);
    await recordAudit(ctx.tx, ctx, { action: 'sp_user.invitation_resent', entity: 'invitation', entityId: inv.id, spId, after: { email: inv.email } });
    return this.repo.userInfo(ctx.tx, spId);
  }

  async revokeInvitation(ctx: ScopedContext, spId: string): Promise<SpUserInfo> {
    await this.get(ctx, spId);
    const pending = await this.invitations.findPending(ctx.tx, { spId, kind: 'SP_USER' });
    if (!pending) throw new AppError('INVALID_STATE');
    await this.invitations.revoke(ctx, pending);
    await recordAudit(ctx.tx, ctx, { action: 'sp_user.invitation_revoked', entity: 'invitation', entityId: pending.id, spId, before: { email: pending.email } });
    return this.repo.userInfo(ctx.tx, spId);
  }

  async disableUser(ctx: ScopedContext, spId: string): Promise<SpUserInfo> {
    await this.get(ctx, spId);
    const link = await this.repo.findSpUser(ctx.tx, spId);
    if (!link || link.status !== 'ACTIVE') throw new AppError('INVALID_STATE');
    await this.repo.setSpUserStatus(ctx.tx, link.id, 'DISABLED', ctx.user.id);
    await this.repo.endSessions(ctx.tx, link.userId);
    await recordAudit(ctx.tx, ctx, { action: 'sp_user.disabled', entity: 'sp_user', entityId: link.id, spId });
    return this.repo.userInfo(ctx.tx, spId);
  }

  async enableUser(ctx: ScopedContext, spId: string): Promise<SpUserInfo> {
    await this.get(ctx, spId);
    const link = await this.repo.findSpUser(ctx.tx, spId);
    if (!link || link.status !== 'DISABLED') throw new AppError('INVALID_STATE');
    await this.repo.setSpUserStatus(ctx.tx, link.id, 'ACTIVE', ctx.user.id);
    await recordAudit(ctx.tx, ctx, { action: 'sp_user.enabled', entity: 'sp_user', entityId: link.id, spId });
    return this.repo.userInfo(ctx.tx, spId);
  }

  // ── helpers ──────────────────────────────────────────────────────────────────────────────────

  private async write(ctx: ScopedContext, id: string, expected: number, values: SpWrite): Promise<void> {
    const ok = await this.repo.update(ctx.tx, id, expected, ctx.user.id, values);
    if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.repo.find(ctx.tx, id) });
  }

  /** AC-5.3. The existing SP is named only to people who may open it. */
  private async assertJibFree(ctx: ScopedContext, jib: string, excludeId?: string): Promise<void> {
    const dup = await this.repo.findByJib(ctx.tx, jib, excludeId);
    if (!dup) return;
    const visible = ctx.role === 'OWNER' || (await this.repo.isAssigned(ctx.tx, dup.id, ctx.user.id));
    throw new AppError('SP_JIB_DUPLICATE', visible ? { id: dup.id, name: dup.name } : undefined);
  }
}

export type { Tx };

/** R-26.1.1: a small entrepreneur is never in PDV. */
function assertCategory(v: { tax_regime: SpRow['tax_regime']; pdv_status: SpRow['pdv_status'] }): void {
  if (!isValidCategory(v)) throw new AppError('VALIDATION_FAILED', undefined, { pdv_status: 'sp_form.err_pdv_small' });
}
