import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError, RESERVED_ALIASES, type EmailIntake } from '@sp/contracts';
import type { z } from 'zod';
import type { EmailIntakeUpdateSchema, EmailSenderInputSchema } from '@sp/contracts';
import type { Env } from '../env';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { ENV } from '../platform/tokens';
import { EmailIntakeRepository } from './email-intake.repository';
import { EMAIL_INTAKE_PROVIDER, type EmailIntakeProvider } from './ports';

/** A name made of letters, digits and single hyphens from a firm's name; the OWNER can change it. */
export const slugOf = (name: string): string =>
  name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/g, '') || 'biro';

/** The aliases offered to a new firm, in order: its name, then the name with a number until one is free. */
function* aliasCandidates(firmName: string): Generator<string> {
  let base = slugOf(firmName);
  if (base.length < 3 || RESERVED_ALIASES.includes(base)) base = `biro-${base}`.replace(/-+$/g, '');
  yield base;
  for (let i = 0; i < 20; i++) yield `${base.slice(0, 26)}-${randomInt(10, 10000)}`;
}

type Update = z.infer<typeof EmailIntakeUpdateSchema>;
type SenderInput = z.infer<typeof EmailSenderInputSchema>;

/** The firm's email address, verified senders and switches (business 25.2, 25.3, 25.7). */
@Injectable()
export class EmailIntakeService {
  constructor(
    @Inject(EmailIntakeRepository) private readonly repo: EmailIntakeRepository,
    @Inject(EMAIL_INTAKE_PROVIDER) private readonly provider: EmailIntakeProvider,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async get(ctx: ScopedContext): Promise<EmailIntake> {
    let row = await this.intakeRow(ctx);
    // A failure never blocks the owner: the state shows what is wrong, and the next read tries again (tech 12.2).
    if (row.syncState !== 'SYNCED') {
      const result = await this.provider.provision({ firmId: ctx.firmId, address: this.address(row.alias) });
      await this.repo.update(ctx.tx, ctx.firmId, ctx.actor.id, result.ok
        ? { syncState: 'SYNCED', syncError: null, syncedAt: new Date() }
        : { syncState: 'FAILED', syncError: result.error });
      row = await this.intakeRow(ctx);
    }
    return this.view(ctx, row);
  }

  async update(ctx: ScopedContext, input: Update): Promise<EmailIntake> {
    const before = await this.get(ctx);
    await this.repo.update(ctx.tx, ctx.firmId, ctx.actor.id, {
      ...(input.auto_scan === undefined ? {} : { autoScan: input.auto_scan }),
      ...(input.paused === undefined ? {} : { paused: input.paused }),
    });
    const after = await this.get(ctx);
    await recordAudit(ctx.tx, ctx, { action: 'email_intake.updated', entity: 'email_intake', entityId: ctx.firmId, before: { auto_scan: before.auto_scan, paused: before.paused }, after: { auto_scan: after.auto_scan, paused: after.paused } });
    return after;
  }

  async setAlias(ctx: ScopedContext, alias: string): Promise<EmailIntake> {
    const before = await this.get(ctx);
    if (before.alias === alias) return before;
    // The new address has to be provisioned again; the old one stops working at once.
    if (!(await this.repo.setAlias(ctx.tx, ctx.firmId, ctx.actor.id, alias))) throw new AppError('VALIDATION_FAILED', undefined, { alias: 'email_intake.err_alias_taken' });
    const after = await this.get(ctx);
    await recordAudit(ctx.tx, ctx, { action: 'email_intake.alias_changed', entity: 'email_intake', entityId: ctx.firmId, before: { address: before.address }, after: { address: after.address } });
    return after;
  }

  async addSender(ctx: ScopedContext, input: SenderInput): Promise<EmailIntake> {
    await this.get(ctx);
    if (input.sp_id && !(await this.repo.spExists(ctx.tx, input.sp_id))) throw new AppError('NOT_FOUND');
    if (await this.repo.senderExists(ctx.tx, input.kind, input.value)) throw new AppError('VALIDATION_FAILED', undefined, { value: 'email_intake.err_duplicate' });
    const id = await this.repo.insertSender(ctx.tx, ctx.firmId, ctx.actor.id, { kind: input.kind, value: input.value, spId: input.sp_id ?? null });
    await recordAudit(ctx.tx, ctx, { action: 'email_sender.added', entity: 'email_sender', entityId: id, after: { kind: input.kind, value: input.value, sp_id: input.sp_id ?? null } });
    // The provider keeps a copy (tech 12.2). A failure never blocks the user; the rule is saved here either way.
    await this.provider.syncSender({ firmId: ctx.firmId, action: 'ADD', rule: { kind: input.kind, value: input.value, spId: input.sp_id ?? null } });
    return this.get(ctx);
  }

  async removeSender(ctx: ScopedContext, id: string): Promise<EmailIntake> {
    const row = await this.repo.sender(ctx.tx, id);
    if (!row) throw new AppError('NOT_FOUND');
    await this.repo.deleteSender(ctx.tx, id);
    await recordAudit(ctx.tx, ctx, { action: 'email_sender.removed', entity: 'email_sender', entityId: id, before: { kind: row.kind, value: row.value, sp_id: row.spId } });
    await this.provider.syncSender({ firmId: ctx.firmId, action: 'REMOVE', rule: { kind: row.kind as 'EMAIL' | 'DOMAIN' | 'BLOCK', value: row.value, spId: row.spId } });
    return this.get(ctx);
  }

  private address(alias: string): string {
    return `${alias}@${this.env.EMAIL_INBOUND_DOMAIN}`;
  }

  private async intakeRow(ctx: ScopedContext) {
    return this.repo.intake(ctx.tx, ctx.firmId, ctx.actor.id, aliasCandidates(await this.repo.firmName(ctx.tx, ctx.firmId)));
  }

  private async view(ctx: ScopedContext, row: Awaited<ReturnType<EmailIntakeRepository['intake']>>): Promise<EmailIntake> {
    const senders = await this.repo.senders(ctx.tx);
    const missing: EmailIntake['missing'] = [];
    if (row.syncState !== 'SYNCED') missing.push('SYNC');
    const state: EmailIntake['state'] = row.paused ? 'PAUSED' : missing.length > 0 ? 'NOT_READY' : row.lastReceivedAt ? 'ACTIVE' : 'WAITING';
    return {
      alias: row.alias, address: this.address(row.alias),
      state, missing,
      sync_state: row.syncState as EmailIntake['sync_state'],
      auto_scan: row.autoScan, paused: row.paused,
      last_received_at: row.lastReceivedAt?.toISOString() ?? null,
      senders: senders.map((s) => ({ id: s.id, kind: s.kind as EmailIntake['senders'][number]['kind'], value: s.value, sp_id: s.spId, sp_name: s.spName, created_at: s.createdAt.toISOString() })),
      version: row.version,
    };
  }
}
