import { Inject, Injectable } from '@nestjs/common';
import { AppError, type MemberRole, type TeamRow } from '@sp/contracts';
import { InvitationsService } from '../invitations/invitations.service';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { TeamRepository, toInvitationRow } from './team.repository';

@Injectable()
export class TeamService {
  constructor(
    @Inject(TeamRepository) private readonly repo: TeamRepository,
    @Inject(InvitationsService) private readonly invitations: InvitationsService,
  ) {}

  list(ctx: ScopedContext): Promise<{ rows: TeamRow[] }> {
    return this.repo.list(ctx.tx).then((rows) => ({ rows }));
  }

  async invite(ctx: ScopedContext, input: { email: string; role: MemberRole }): Promise<TeamRow> {
    const email = input.email.trim().toLowerCase();
    if (await this.repo.existsByEmail(ctx.tx, email)) throw new AppError('ALREADY_MEMBER');
    const inv = await this.invitations.issue(ctx, { kind: 'MEMBER', email, role: input.role });
    await recordAudit(ctx.tx, ctx, { action: 'member.invited', entity: 'invitation', entityId: inv.id, after: { email, role: input.role } });
    return toInvitationRow(inv);
  }

  async resend(ctx: ScopedContext, id: string): Promise<TeamRow> {
    const pending = await this.invitations.findPending(ctx.tx, { id, kind: 'MEMBER' });
    if (!pending) throw new AppError('NOT_FOUND');
    const inv = await this.invitations.reissue(ctx, pending, null);
    await recordAudit(ctx.tx, ctx, { action: 'member.invitation_resent', entity: 'invitation', entityId: id, after: { email: inv.email } });
    return toInvitationRow(inv);
  }

  async revoke(ctx: ScopedContext, id: string): Promise<void> {
    const pending = await this.invitations.findPending(ctx.tx, { id, kind: 'MEMBER' });
    if (!pending) throw new AppError('NOT_FOUND');
    await this.invitations.revoke(ctx, pending);
    await recordAudit(ctx.tx, ctx, { action: 'member.invitation_revoked', entity: 'invitation', entityId: id, before: { email: pending.email } });
  }

  async changeRole(ctx: ScopedContext, id: string, expectedVersion: number, role: MemberRole): Promise<TeamRow> {
    const before = await this.member(ctx, id, expectedVersion);
    if (before.role === role) return before;
    if (before.role === 'OWNER' && before.status === 'ACTIVE') await this.assertNotLastOwner(ctx, id);
    await this.write(ctx, id, expectedVersion, { role });
    return this.audited(ctx, 'member.role_changed', id, before);
  }

  async disable(ctx: ScopedContext, id: string, expectedVersion: number): Promise<TeamRow> {
    const before = await this.member(ctx, id, expectedVersion);
    if (before.status !== 'ACTIVE') throw new AppError('INVALID_STATE');
    if (before.role === 'OWNER') await this.assertNotLastOwner(ctx, id);
    await this.write(ctx, id, expectedVersion, { status: 'DISABLED' });
    // R-1.4.3: their SPs become "Nedodijeljeni" until an owner reassigns them.
    await this.repo.unassignAll(ctx.tx, before.user_id!);
    return this.audited(ctx, 'member.disabled', id, before);
  }

  async enable(ctx: ScopedContext, id: string, expectedVersion: number): Promise<TeamRow> {
    const before = await this.member(ctx, id, expectedVersion);
    if (before.status !== 'DISABLED') throw new AppError('INVALID_STATE');
    await this.write(ctx, id, expectedVersion, { status: 'ACTIVE' });
    return this.audited(ctx, 'member.enabled', id, before);
  }

  async remove(ctx: ScopedContext, id: string): Promise<void> {
    const before = await this.get(ctx, id);
    if (before.role === 'OWNER' && before.status === 'ACTIVE') await this.assertNotLastOwner(ctx, id);
    if (await this.repo.hasActed(ctx.tx, before.user_id!)) throw new AppError('INVALID_STATE');
    await this.repo.unassignAll(ctx.tx, before.user_id!);
    await this.repo.remove(ctx.tx, id);
    await recordAudit(ctx.tx, ctx, { action: 'member.removed', entity: 'firm_member', entityId: id, before });
  }

  /** Bulk assignment (business 5.2): both lists in one call, one audit event. */
  async assign(ctx: ScopedContext, id: string, input: { assign: string[]; unassign: string[] }): Promise<TeamRow> {
    const before = await this.get(ctx, id);
    if (before.status !== 'ACTIVE') throw new AppError('INVALID_STATE');
    const all = [...new Set([...input.assign, ...input.unassign])];
    if ((await this.repo.countSps(ctx.tx, all)) !== all.length) throw new AppError('NOT_FOUND');
    await this.repo.assign(ctx.tx, { firmId: ctx.firmId, actorId: ctx.user.id }, before.user_id!, input.assign);
    await this.repo.unassign(ctx.tx, before.user_id!, input.unassign);
    const after = await this.get(ctx, id);
    await recordAudit(ctx.tx, ctx, {
      action: 'member.assigned', entity: 'firm_member', entityId: id, before, after: { ...after, assigned: input.assign, unassigned: input.unassign },
    });
    return after;
  }

  // ── helpers ──────────────────────────────────────────────────────────────────────────────────

  private async get(ctx: ScopedContext, id: string): Promise<TeamRow> {
    const row = await this.repo.find(ctx.tx, id);
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  private async member(ctx: ScopedContext, id: string, expectedVersion: number): Promise<TeamRow> {
    const row = await this.get(ctx, id);
    if (row.version !== expectedVersion) throw new AppError('VERSION_CONFLICT', { current: row });
    return row;
  }

  private async assertNotLastOwner(ctx: ScopedContext, id: string): Promise<void> {
    if ((await this.repo.otherActiveOwners(ctx.tx, id)) === 0) throw new AppError('LAST_OWNER');
  }

  private async write(ctx: ScopedContext, id: string, expected: number, values: { role?: MemberRole; status?: 'ACTIVE' | 'DISABLED' }): Promise<void> {
    if (!(await this.repo.update(ctx.tx, id, expected, ctx.user.id, values))) {
      throw new AppError('VERSION_CONFLICT', { current: await this.repo.find(ctx.tx, id) });
    }
  }

  private async audited(ctx: ScopedContext, action: string, id: string, before: TeamRow): Promise<TeamRow> {
    const after = await this.get(ctx, id);
    await recordAudit(ctx.tx, ctx, { action, entity: 'firm_member', entityId: id, before, after });
    return after;
  }
}
