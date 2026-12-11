import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, type ListInput, type ListOutput, type SpFields, type SpRow, type SpUserInfo,
} from '@sp/contracts';
import type { Tx } from '@sp/db';
import { BillingService } from '../billing/billing.service';
import { InvitationsService } from '../invitations/invitations.service';
import { LocationsRepository } from '../locations/locations.repository';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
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
  put('smallEntrepreneur', input.small_entrepreneur);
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
    const after = await this.get(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: 'sp.created', entity: 'sp', entityId: id, spId: id, after });
    return after;
  }

  async update(ctx: ScopedContext, id: string, input: SpFields & { expected_version: number }): Promise<SpRow> {
    const before = await this.get(ctx, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    const values = await this.withMunicipality(ctx, input, toWrite(input));
    if (values.jib && values.jib !== before.jib) await this.assertJibFree(ctx, values.jib, id);
    await this.write(ctx, id, input.expected_version, values);
    const after = await this.get(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: 'sp.updated', entity: 'sp', entityId: id, spId: id, before, after });
    return after;
  }

  async activate(ctx: ScopedContext, id: string, expectedVersion: number): Promise<SpRow> {
    const before = await this.get(ctx, id);
    if (before.version !== expectedVersion) throw new AppError('VERSION_CONFLICT', { current: before });
    if (before.status !== 'DRAFT') throw new AppError('INVALID_STATE');
    if (before.missing.length > 0) throw new AppError('SP_INCOMPLETE', { missing: before.missing });
    await this.write(ctx, id, expectedVersion, { status: 'ACTIVE' });
    const after = await this.get(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: 'sp.activated', entity: 'sp', entityId: id, spId: id, before, after });
    return after;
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
