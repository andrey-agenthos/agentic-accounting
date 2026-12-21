import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError, EmailAliasSchema, RESERVED_ALIASES, type EmailAliasCheck, type EmailIntake } from '@sp/contracts';
import { sql, type Database } from '@sp/db';
import type { z } from 'zod';
import type { EmailIntakeUpdateSchema, EmailSenderInputSchema } from '@sp/contracts';
import type { Env } from '../env';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { DATABASE, ENV } from '../platform/tokens';
import { EmailIntakeRepository } from './email-intake.repository';
import { EMAIL_INTAKE_PROVIDER, type EmailIntakeProvider, type ProvisionInboxResult } from './ports';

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

/** Aliases near `alias` to offer when it is taken: `alias-2`, `alias-3`, … within the 32-character limit. */
function* nearAliases(alias: string): Generator<string> {
  for (let n = 2; n < 100; n++) yield `${alias.slice(0, 32 - String(n).length - 1).replace(/-+$/g, '')}-${n}`;
}

type Update = z.infer<typeof EmailIntakeUpdateSchema>;
type SenderInput = z.infer<typeof EmailSenderInputSchema>;
type IntakeRow = Awaited<ReturnType<EmailIntakeRepository['intake']>>;
/** What syncing needs: a request's context, or the background pass acting as the system. */
type Scope = Pick<ScopedContext, 'tx' | 'firmId'> & { actor: { id: string | null } };

/**
 * The firm's email address, verified senders and switches (business 25.2, 25.3, 25.7). The address lives at VorxOS (tech 12.2):
 * an alias is free only if no other firm here and no other VorxOS customer has it, so the check and the save ask the provider.
 */
@Injectable()
export class EmailIntakeService {
  constructor(
    @Inject(EmailIntakeRepository) private readonly repo: EmailIntakeRepository,
    @Inject(EMAIL_INTAKE_PROVIDER) private readonly provider: EmailIntakeProvider,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async get(ctx: ScopedContext): Promise<EmailIntake> {
    let row = await this.intakeRow(ctx);
    // A failure never blocks the owner: the state shows what is wrong, and the next read tries again (tech 12.2).
    // No inbox id: a firm from before the VorxOS connection (the stand-in marked it synced), so make it now.
    if (row.syncState !== 'SYNCED' || !row.vorxosInboxId) row = await this.sync(ctx, row);
    return this.view(ctx, row);
  }

  /**
   * Gives every firm whose address is not at the provider yet (new, failed, or from before the VorxOS connection) its inbox,
   * so mail works without anyone opening the settings screen. Runs in the background; one firm's failure never stops the rest.
   */
  async provisionPending(limit = 50): Promise<number> {
    const firms = await this.db.runCrossFirm('email intake: firms whose address is not at the provider yet', async (tx) =>
      ((await tx.execute(sql`SELECT firm_id FROM email_intake WHERE sync_state <> 'SYNCED' OR vorxos_inbox_id IS NULL ORDER BY updated_at LIMIT ${limit}`)).rows as { firm_id: string }[]).map((r) => r.firm_id));
    let synced = 0;
    for (const firmId of firms) {
      const ok = await this.db.runInScope({ firmId, actor: { type: 'system', id: null } }, async (tx) => {
        const scope: Scope = { tx, firmId, actor: { id: null } };
        return (await this.sync(scope, await this.intakeRow(scope))).syncState === 'SYNCED';
      }).catch(() => false);
      if (ok) synced++;
    }
    return synced;
  }

  /**
   * Makes the provider's inbox match the row. When the provider says the alias is someone else's (an alias picked before the
   * provider was asked, or taken there meanwhile), the first free suggestion is taken instead; the owner can change it.
   */
  private async sync(ctx: Scope, row: IntakeRow): Promise<IntakeRow> {
    let result = await this.provision(ctx, row, row.alias);
    if (!result.ok && result.taken) {
      const free = await this.firstFree(ctx, result.taken.suggestions);
      if (free && (await this.repo.setAlias(ctx.tx, ctx.firmId, ctx.actor.id, free))) result = await this.provision(ctx, row, free);
    }
    await this.repo.update(ctx.tx, ctx.firmId, ctx.actor.id, result.ok
      ? { syncState: 'SYNCED', syncError: null, syncedAt: new Date(), vorxosGroupId: result.inbox.groupId, vorxosInboxId: result.inbox.inboxId, address: result.inbox.address }
      : { syncState: 'FAILED', syncError: result.error });
    // A new inbox starts with no senders and active: give it the firm's verified senders and its pause, or all mail is held.
    if (result.ok && result.inbox.inboxId !== row.vorxosInboxId) await this.pushSettings(ctx, result.inbox.inboxId, row.paused);
    return this.intakeRow(ctx);
  }

  private async pushSettings(ctx: Scope, inboxId: string, paused: boolean): Promise<void> {
    for (const s of await this.repo.senders(ctx.tx)) {
      if (s.kind === 'BLOCK') continue; // kept in the app (V-9 not built)
      await this.provider.syncSender({ firmId: ctx.firmId, inboxId, action: 'ADD', rule: { kind: s.kind as 'EMAIL' | 'DOMAIN', value: s.value, spId: s.spId } });
    }
    if (paused) await this.provider.setPaused({ firmId: ctx.firmId, inboxId, paused: true });
  }

  private async provision(ctx: Scope, row: IntakeRow, alias: string): Promise<ProvisionInboxResult> {
    return this.provider.provisionInbox({ firmId: ctx.firmId, firmName: await this.repo.firmName(ctx.tx, ctx.firmId), alias, groupId: row.vorxosGroupId, inboxId: row.vorxosInboxId });
  }

  async update(ctx: ScopedContext, input: Update): Promise<EmailIntake> {
    const before = await this.get(ctx);
    await this.repo.update(ctx.tx, ctx.firmId, ctx.actor.id, {
      ...(input.auto_scan === undefined ? {} : { autoScan: input.auto_scan }),
      ...(input.paused === undefined ? {} : { paused: input.paused }),
    });
    if (input.paused !== undefined && input.paused !== before.paused) {
      // VorxOS stops reading mail too, so a paused firm spends no credits; a failure is retried by the next change.
      await this.provider.setPaused({ firmId: ctx.firmId, inboxId: await this.inboxId(ctx), paused: input.paused });
    }
    const after = await this.get(ctx);
    await recordAudit(ctx.tx, ctx, { action: 'email_intake.updated', entity: 'email_intake', entityId: ctx.firmId, before: { auto_scan: before.auto_scan, paused: before.paused }, after: { auto_scan: after.auto_scan, paused: after.paused } });
    return after;
  }

  /** Is `input` free for this firm? Format and reserved names here, then other firms here, then the provider (business 25.2). */
  async checkAlias(ctx: ScopedContext, input: string): Promise<EmailAliasCheck> {
    const alias = input.trim().toLowerCase();
    const row = await this.intakeRow(ctx);
    const answer = (available: boolean, reason: EmailAliasCheck['reason'], suggestions: string[] = []): EmailAliasCheck => ({
      alias, address: `${alias}@${this.domainOf(row)}`, available, current: alias === row.alias, reason, suggestions,
    });
    const parsed = EmailAliasSchema.safeParse(alias);
    if (!parsed.success) {
      const reserved = parsed.error.issues.some((i) => i.message === 'email_intake.err_alias_reserved');
      return answer(false, reserved ? 'RESERVED' : 'INVALID', reserved ? await this.suggest(ctx, alias) : []);
    }
    if (alias === row.alias) return answer(true, null);
    if (await this.heldByAnotherFirm(alias, ctx.firmId)) return answer(false, 'TAKEN', await this.suggest(ctx, alias));
    const there = await this.provider.checkAlias(alias);
    // The provider cannot tell now: say it looks free; saving asks again and refuses a taken one.
    if (!there || there.available) return answer(true, null);
    const reason = there.reason === 'INVALID' ? 'INVALID' : there.reason === 'RESERVED' ? 'RESERVED' : 'TAKEN';
    return answer(false, reason, reason === 'INVALID' ? [] : await this.suggest(ctx, alias, there.suggestions));
  }

  async setAlias(ctx: ScopedContext, alias: string): Promise<EmailIntake> {
    const before = await this.get(ctx);
    if (before.alias === alias) return before;
    const taken = async (suggestions: string[] = []) => new AppError('VALIDATION_FAILED', { suggestions: await this.suggest(ctx, alias, suggestions) }, { alias: 'email_intake.err_alias_taken' });
    if (await this.heldByAnotherFirm(alias, ctx.firmId)) throw await taken();
    const row = await this.intakeRow(ctx);
    // The provider first: a taken alias changes nothing here. Any other failure keeps the new alias and retries on the next read.
    const result = await this.provision(ctx, row, alias);
    if (!result.ok && result.taken) throw await taken(result.taken.suggestions);
    // A savepoint keeps a race with another firm (unique violation) from aborting the request.
    if (!(await this.repo.setAlias(ctx.tx, ctx.firmId, ctx.actor.id, alias))) throw await taken();
    await this.repo.update(ctx.tx, ctx.firmId, ctx.actor.id, result.ok
      ? { syncState: 'SYNCED', syncError: null, syncedAt: new Date(), vorxosGroupId: result.inbox.groupId, vorxosInboxId: result.inbox.inboxId, address: result.inbox.address }
      : { syncState: 'FAILED', syncError: result.error, address: null });
    const after = await this.view(ctx, await this.intakeRow(ctx));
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
    await this.provider.syncSender({ firmId: ctx.firmId, inboxId: await this.inboxId(ctx), action: 'ADD', rule: { kind: input.kind, value: input.value, spId: input.sp_id ?? null } });
    return this.get(ctx);
  }

  async removeSender(ctx: ScopedContext, id: string): Promise<EmailIntake> {
    const row = await this.repo.sender(ctx.tx, id);
    if (!row) throw new AppError('NOT_FOUND');
    await this.repo.deleteSender(ctx.tx, id);
    await recordAudit(ctx.tx, ctx, { action: 'email_sender.removed', entity: 'email_sender', entityId: id, before: { kind: row.kind, value: row.value, sp_id: row.spId } });
    await this.provider.syncSender({ firmId: ctx.firmId, inboxId: await this.inboxId(ctx), action: 'REMOVE', rule: { kind: row.kind as 'EMAIL' | 'DOMAIN' | 'BLOCK', value: row.value, spId: row.spId } });
    return this.get(ctx);
  }

  /** The provider's inbox of the firm, or null before the first successful sync. */
  async inboxId(ctx: ScopedContext): Promise<string | null> {
    return (await this.intakeRow(ctx)).vorxosInboxId;
  }

  /** True when another firm of this app holds the alias (RLS hides their rows, so this reads across firms). */
  private heldByAnotherFirm(alias: string, firmId: string): Promise<boolean> {
    return this.db.runCrossFirm('email alias: is it free across firms', async (tx) =>
      (await tx.execute(sql`SELECT 1 FROM email_intake WHERE alias = ${alias} AND firm_id <> ${firmId} LIMIT 1`)).rows.length > 0);
  }

  /** Up to three free aliases: the provider's, then near ones, each free here and well-formed. */
  private async suggest(ctx: ScopedContext, alias: string, fromProvider: string[] = []): Promise<string[]> {
    const out: string[] = [];
    const base = alias.replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '') || 'biro';
    for (const c of [...fromProvider, ...nearAliases(base)]) {
      if (out.length >= 3) break;
      if (out.includes(c) || !EmailAliasSchema.safeParse(c).success || (await this.heldByAnotherFirm(c, ctx.firmId))) continue;
      // Near aliases the provider did not offer are checked there too, when it can tell.
      if (!fromProvider.includes(c)) {
        const there = await this.provider.checkAlias(c);
        if (there && !there.available) continue;
      }
      out.push(c);
    }
    return out;
  }

  private async firstFree(ctx: Scope, candidates: string[]): Promise<string | null> {
    for (const c of candidates) if (EmailAliasSchema.safeParse(c).success && !(await this.heldByAnotherFirm(c, ctx.firmId))) return c;
    return null;
  }

  private domainOf(row: IntakeRow): string {
    return row.address?.split('@')[1] ?? this.env.EMAIL_INBOUND_DOMAIN;
  }

  private address(row: IntakeRow): string {
    return `${row.alias}@${this.domainOf(row)}`;
  }

  private async intakeRow(ctx: Scope) {
    return this.repo.intake(ctx.tx, ctx.firmId, ctx.actor.id, aliasCandidates(await this.repo.firmName(ctx.tx, ctx.firmId)));
  }

  private async view(ctx: ScopedContext, row: IntakeRow): Promise<EmailIntake> {
    const senders = await this.repo.senders(ctx.tx);
    const missing: EmailIntake['missing'] = [];
    if (row.syncState !== 'SYNCED') missing.push('SYNC');
    const state: EmailIntake['state'] = row.paused ? 'PAUSED' : missing.length > 0 ? 'NOT_READY' : row.lastReceivedAt ? 'ACTIVE' : 'WAITING';
    return {
      alias: row.alias, address: this.address(row),
      state, missing,
      sync_state: row.syncState as EmailIntake['sync_state'],
      auto_scan: row.autoScan, paused: row.paused,
      last_received_at: row.lastReceivedAt?.toISOString() ?? null,
      senders: senders.map((s) => ({ id: s.id, kind: s.kind as EmailIntake['senders'][number]['kind'], value: s.value, sp_id: s.spId, sp_name: s.spName, created_at: s.createdAt.toISOString() })),
      version: row.version,
    };
  }
}
