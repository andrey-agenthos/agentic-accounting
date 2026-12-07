import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AppError, type ExportRow, type SpRow } from '@sp/contracts';
import { and, asc, desc, eq, schema, sql, type ConfigReader, type Database, type Tx } from '@sp/db';
import { exportReadyEmail, renderHtml } from '@sp/email';
import { BillingService } from '../billing/billing.service';
import { CONFIG } from '../config/config.module';
import { sarajevoToday } from '../config/today';
import { runsBackground, type Env } from '../env';
import type { EmailTransport } from '../platform/email';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { DATABASE, EMAIL, ENV } from '../platform/tokens';
import { SpsService } from '../sps/sps.service';
import { STORAGE, type Storage } from '../statements/ports';
import { collectSp, spTables } from './collect';
import { toCsv } from './csv';
import { zip, type ZipEntry } from './zip';

const SYSTEM = { type: 'system' as const, id: null };
const DAY = 86_400_000;
const MAINTENANCE_MS = 60 * 60 * 1000;
/** Tables whose rows are not "booked data": an SP that has none of the others may be purged at once (business 19.6). */
const NOT_BOOKED = new Set(['sp_settings', 'sp_fee_schedule', 'bank_account', 'sp_user', 'sp_assignment', 'customer', 'data_export', 'audit_event']);
/** Sentinel the UI shows as "Bivši član" (business 19.1); the real name and e-mail are gone. */
export const FORMER_MEMBER = 'former-member';

type ExportDbRow = typeof schema.dataExport.$inferSelect;

const toExportRow = (r: ExportDbRow, spName: string | null): ExportRow => ({
  id: r.id, kind: r.kind as ExportRow['kind'], sp_id: r.spId, sp_name: spName, status: r.status as ExportRow['status'], file_name: r.fileName,
  size_bytes: r.sizeBytes, failure: r.failure, requested_at: r.createdAt.toISOString(), finished_at: r.finishedAt?.toISOString() ?? null,
  expires_at: r.expiresAt?.toISOString() ?? null,
});

/** Data download (business 19.5), ending an SP, closing a firm and the retention jobs (19.6). */
@Injectable()
export class LifecycleService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Lifecycle');
  private timer: NodeJS.Timeout | undefined;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(EMAIL) private readonly email: EmailTransport,
    @Inject(CONFIG) private readonly config: ConfigReader,
    @Inject(ENV) private readonly env: Env,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(SpsService) private readonly sps: SpsService,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test' || this.env.MAINTENANCE === 'off' || !runsBackground(this.env)) return;
    this.timer = setInterval(() => void this.runMaintenance().catch((err: unknown) => this.log.error(err)), MAINTENANCE_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Resolves when the queued export work has finished (tests, shutdown). */
  idle(): Promise<void> {
    return this.chain;
  }

  private cfg<T>(key: string): T {
    return this.config.get<T>(key, sarajevoToday());
  }

  // ── exports ─────────────────────────────────────────────────────────────────────────────────
  async requestExport(ctx: ScopedContext, kind: 'SP' | 'FIRM', spId: string | null): Promise<ExportRow> {
    const [row] = await ctx.tx.insert(schema.dataExport).values({
      firmId: ctx.firmId, spId, kind, requestedBy: ctx.user.id, createdBy: ctx.actor.id, updatedBy: ctx.actor.id,
    }).returning();
    await recordAudit(ctx.tx, ctx, { action: 'export.requested', entity: 'data_export', entityId: row!.id, spId, after: { kind } });
    ctx.afterCommit(async () => { this.kick(); });
    return toExportRow(row!, spId ? await this.spName(ctx.tx, spId) : null);
  }

  private async spName(tx: Tx, spId: string): Promise<string | null> {
    const [s] = await tx.select({ name: schema.sp.name }).from(schema.sp).where(eq(schema.sp.id, spId));
    return s?.name ?? null;
  }

  async listExports(ctx: ScopedContext, spId: string | null): Promise<{ rows: ExportRow[] }> {
    const rows = await ctx.tx
      .select({ e: schema.dataExport, spName: schema.sp.name })
      .from(schema.dataExport)
      .leftJoin(schema.sp, eq(schema.sp.id, schema.dataExport.spId))
      .where(spId ? eq(schema.dataExport.spId, spId) : undefined)
      .orderBy(desc(schema.dataExport.createdAt))
      .limit(50);
    return { rows: rows.map((r) => toExportRow(r.e, r.spName)) };
  }

  async exportLink(ctx: ScopedContext, id: string, spId: string | null): Promise<{ url: string; expires_at: string; file_name: string }> {
    const [row] = await ctx.tx.select().from(schema.dataExport).where(and(eq(schema.dataExport.id, id), spId ? eq(schema.dataExport.spId, spId) : sql`true`));
    if (!row || (spId === null && row.kind !== 'FIRM')) throw new AppError('NOT_FOUND');
    if (row.status !== 'READY' || !row.storageKey || !row.expiresAt || row.expiresAt <= new Date()) throw new AppError('EXPORT_NOT_READY');
    const url = await this.storage.signGet(row.storageKey, 3600);
    await recordAudit(ctx.tx, ctx, { action: 'export.downloaded', entity: 'data_export', entityId: id, spId: row.spId });
    return { url, expires_at: row.expiresAt.toISOString(), file_name: row.fileName ?? 'export.zip' };
  }

  private kick(): void {
    this.chain = this.chain.then(async () => { await this.processQueue(); }).catch((err: unknown) => this.log.error(err));
  }

  /** Runs every queued export (the worker app takes this over, tech spec 05). */
  async processQueue(): Promise<number> {
    const queued = await this.db.runCrossFirm('export queue', (tx) =>
      tx.select({ id: schema.dataExport.id, firmId: schema.dataExport.firmId }).from(schema.dataExport).where(eq(schema.dataExport.status, 'QUEUED')).orderBy(asc(schema.dataExport.createdAt)).limit(20));
    for (const q of queued) await this.runExport(q.firmId, q.id);
    return queued.length;
  }

  private async runExport(firmId: string, id: string): Promise<void> {
    const scope = { firmId, actor: SYSTEM };
    const row = await this.db.runInScope(scope, async (tx) => {
      const [r] = await tx.update(schema.dataExport).set({ status: 'RUNNING', updatedAt: new Date() }).where(and(eq(schema.dataExport.id, id), eq(schema.dataExport.status, 'QUEUED'))).returning();
      return r;
    });
    if (!row) return;
    const audit = (tx: Tx, action: string, after?: unknown) =>
      recordAudit(tx, { firmId, actor: SYSTEM, requestId: 'export-job' }, { action, entity: 'data_export', entityId: id, spId: row.spId, after });
    try {
      const built = await this.db.runInScope(scope, (tx) => (row.kind === 'SP' ? this.buildSpZip(tx, row.spId!) : this.buildFirmZip(tx, firmId)));
      const key = `${firmId}/exports/${id}.zip`;
      await this.storage.put(key, built.bytes);
      const hours = this.cfg<number>('retention.export_link_hours');
      const expiresAt = new Date(Date.now() + hours * 3_600_000);
      await this.db.runInScope(scope, async (tx) => {
        await tx.update(schema.dataExport).set({
          status: 'READY', storageKey: key, fileName: built.fileName, sizeBytes: built.bytes.length, finishedAt: new Date(), expiresAt, updatedAt: new Date(),
        }).where(eq(schema.dataExport.id, id));
        await audit(tx, 'export.completed', { file: built.fileName, size: built.bytes.length });
        const [u] = await tx.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, row.requestedBy));
        if (u) {
          const params = { file: built.fileName, hours };
          const composed = exportReadyEmail(params, 'ba');
          await this.email.send({ to: u.email, subject: composed.subject, text: composed.text, html: await renderHtml(composed, 'ba'), category: 'export', idempotencyKey: `export:${id}` })
            .catch((err: unknown) => this.log.error(err));
        }
      });
    } catch (err) {
      this.log.error(err);
      await this.db.runInScope(scope, async (tx) => {
        await tx.update(schema.dataExport).set({ status: 'FAILED', failure: 'INTERNAL', finishedAt: new Date(), updatedAt: new Date() }).where(eq(schema.dataExport.id, id));
        await audit(tx, 'export.failed');
      });
    }
  }

  private async buildSpZip(tx: Tx, spId: string): Promise<{ bytes: Buffer; fileName: string }> {
    const [s] = await tx.select({ name: schema.sp.name, jib: schema.sp.jib }).from(schema.sp).where(eq(schema.sp.id, spId));
    const { entries, counts, uploadKeys } = await collectSp(tx, spId);
    const files: ZipEntry[] = [];
    const used = new Set<string>();
    for (const u of uploadKeys) {
      const bytes = await this.storage.read(u.key);
      if (!bytes) continue;
      let name = `files/statements/${u.name}`;
      for (let i = 2; used.has(name); i++) name = `files/statements/${i}-${u.name}`;
      used.add(name);
      files.push({ name, data: bytes });
    }
    const manifest = { generated_at: new Date().toISOString(), sp: { id: spId, name: s?.name ?? null, jib: s?.jib ?? null }, tables: counts, files: files.map((f) => f.name) };
    entries.unshift({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') });
    return { bytes: zip([...entries, ...files]), fileName: `${slug(s?.name ?? 'sp')}-${sarajevoToday()}.zip` };
  }

  private async buildFirmZip(tx: Tx, firmId: string): Promise<{ bytes: Buffer; fileName: string }> {
    const entries: ZipEntry[] = [];
    const csv = async (name: string, query: ReturnType<typeof sql>) => {
      const r = await tx.execute(query);
      entries.push({ name: `firm/${name}.csv`, data: Buffer.from(toCsv(r.fields.map((f) => f.name), r.rows as Record<string, unknown>[]), 'utf8') });
    };
    await csv('firm', sql`SELECT f.id, f.name, s.jib, s.address, s.city, s.municipality, s.email, s.phone, s.license_number, s.default_fee, s.fee_due_day, s.fee_charge_mode FROM firm f LEFT JOIN firm_settings s ON s.firm_id = f.id`);
    await csv('members', sql`SELECT m.id, u.name, u.email, m.role, m.status, m.created_at FROM firm_member m JOIN "user" u ON u.id = m.user_id ORDER BY u.email`);
    await csv('firm_bank_accounts', sql`SELECT * FROM firm_bank_account`);
    await csv('subscription', sql`SELECT status, method, interval, trial_ends_at, current_period_start, current_period_end, cancel_at_period_end FROM subscription`);
    await csv('billing_invoices', sql`SELECT * FROM billing_invoice ORDER BY period_start`);
    await csv('audit_log', sql`SELECT * FROM audit_event ORDER BY at`);
    const spRows = await tx.select({ id: schema.sp.id, name: schema.sp.name }).from(schema.sp).orderBy(asc(schema.sp.name));
    for (const s of spRows) {
      const one = await this.buildSpZip(tx, s.id);
      entries.push({ name: `sps/${one.fileName.replace(/\.zip$/, '')}-${s.id.slice(0, 8)}.zip`, data: one.bytes });
    }
    entries.unshift({ name: 'manifest.json', data: Buffer.from(JSON.stringify({ generated_at: new Date().toISOString(), firm_id: firmId, sps: spRows.length }, null, 2), 'utf8') });
    return { bytes: zip(entries), fileName: `firm-${sarajevoToday()}.zip` };
  }

  // ── ending an SP, closing the firm ──────────────────────────────────────────────────────────
  /** The SP becomes ENDED and read-only; it is purged after `retention.years`, or at once when nothing was booked (19.6). */
  async endSp(ctx: ScopedContext, spId: string, input: { expected_version: number; purge_now?: boolean | undefined }): Promise<SpRow> {
    const before = await this.sps.get(ctx, spId);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    if (before.status === 'ENDED' || before.status === 'DRAFT') throw new AppError('INVALID_STATE');
    if (input.purge_now && (await this.hasBookedData(ctx.tx, spId))) throw new AppError('INVALID_STATE', { reason: 'BOOKED_DATA' });
    const years = this.cfg<number>('retention.years');
    const now = new Date();
    const purgeAfter = new Date(Date.UTC(now.getUTCFullYear() + years, now.getUTCMonth(), now.getUTCDate()));
    const updated = await ctx.tx.update(schema.sp).set({ status: 'ENDED', version: sql`${schema.sp.version} + 1`, updatedAt: now, updatedBy: ctx.actor.id })
      .where(and(eq(schema.sp.id, spId), eq(schema.sp.version, input.expected_version))).returning({ id: schema.sp.id });
    if (updated.length !== 1) throw new AppError('VERSION_CONFLICT', { current: await this.sps.get(ctx, spId) });
    await ctx.tx.insert(schema.spSettings).values({ firmId: ctx.firmId, spId, createdBy: ctx.actor.id, updatedBy: ctx.actor.id }).onConflictDoNothing();
    await ctx.tx.update(schema.spSettings).set({ endedAt: now, purgeAfter, updatedAt: now }).where(eq(schema.spSettings.spId, spId));
    const after = await this.sps.get(ctx, spId);
    await recordAudit(ctx.tx, ctx, { action: 'sp.ended', entity: 'sp', entityId: spId, spId, before: { status: before.status }, after: { status: 'ENDED', purge_after: purgeAfter.toISOString() } });
    if (input.purge_now) {
      await this.purgeSp(ctx.tx, ctx.firmId, spId, ctx.actor, ctx.requestId);
    }
    return after;
  }

  private async hasBookedData(tx: Tx, spId: string): Promise<boolean> {
    for (const t of await spTables(tx)) {
      if (NOT_BOOKED.has(t)) continue;
      const r = await tx.execute(sql`SELECT 1 FROM ${sql.raw(`"${t}"`)} WHERE sp_id = ${spId} LIMIT 1`);
      if (r.rows.length > 0) return true;
    }
    return false;
  }

  /** Deletes the SP and everything that carries its id. The audit trail stays (append-only). */
  async purgeSp(tx: Tx, firmId: string, spId: string, actor: { type: 'member' | 'sp_user' | 'system'; id: string | null }, requestId: string): Promise<void> {
    const uploads = await tx.execute(sql`SELECT storage_key FROM statement_upload WHERE sp_id = ${spId}`);
    const exports = await tx.execute(sql`SELECT storage_key FROM data_export WHERE sp_id = ${spId} AND storage_key IS NOT NULL`);
    let pending = (await spTables(tx)).concat('data_export');
    // Foreign keys decide the order; a table that is still referenced is retried after the others.
    for (let pass = 0; pending.length > 0 && pass < pending.length + 8; pass++) {
      const next: string[] = [];
      for (const t of pending) {
        try {
          await tx.transaction((sub) => sub.execute(sql`DELETE FROM ${sql.raw(`"${t}"`)} WHERE sp_id = ${spId}`));
        } catch {
          next.push(t);
        }
      }
      if (next.length === pending.length) break;
      pending = next;
    }
    if (pending.length > 0) throw new Error(`purge blocked by ${pending.join(',')}`);
    await tx.execute(sql`DELETE FROM sp WHERE id = ${spId}`);
    for (const r of [...uploads.rows, ...exports.rows] as { storage_key: string }[]) await this.storage.delete(r.storage_key).catch(() => undefined);
    await recordAudit(tx, { firmId, actor, requestId }, { action: 'sp.purged', entity: 'sp', entityId: spId, spId });
  }

  /** Closes the firm (business 19.6): the subscription ends at period end, books stay read-only, other data goes after the grace period. */
  async closeFirm(ctx: ScopedContext, confirmName: string): Promise<void> {
    const name = await this.db.runInScope({ firmId: ctx.firmId, actor: ctx.actor }, async (tx) => {
      const [f] = await tx.select({ name: schema.firm.name }).from(schema.firm).where(eq(schema.firm.id, ctx.firmId));
      return f!.name;
    });
    if (confirmName.trim().toLowerCase() !== name.trim().toLowerCase()) throw new AppError('VALIDATION_FAILED', undefined, { confirm_name: 'settings.err_confirm_name' });
    await ctx.tx.insert(schema.firmSettings).values({ firmId: ctx.firmId, createdBy: ctx.actor.id, updatedBy: ctx.actor.id }).onConflictDoNothing();
    const [settings] = await ctx.tx.select().from(schema.firmSettings).where(eq(schema.firmSettings.firmId, ctx.firmId));
    if (settings!.closedAt) throw new AppError('INVALID_STATE');
    const now = new Date();
    const purgeAfter = new Date(now.getTime() + this.cfg<number>('retention.grace_days') * DAY);
    await ctx.tx.update(schema.firmSettings).set({ closedAt: now, closedBy: ctx.user.id, purgeAfter, version: sql`${schema.firmSettings.version} + 1`, updatedAt: now })
      .where(eq(schema.firmSettings.firmId, ctx.firmId));
    await this.billing.cancelForClosure(ctx);
    // The SP books are kept read-only for the retention period, then purged.
    const years = this.cfg<number>('retention.years');
    const booksUntil = new Date(Date.UTC(now.getUTCFullYear() + years, now.getUTCMonth(), now.getUTCDate()));
    const sps = await ctx.tx.select({ id: schema.sp.id }).from(schema.sp);
    for (const s of sps) {
      await ctx.tx.insert(schema.spSettings).values({ firmId: ctx.firmId, spId: s.id }).onConflictDoNothing();
      await ctx.tx.update(schema.spSettings).set({ purgeAfter: booksUntil, updatedAt: now }).where(and(eq(schema.spSettings.spId, s.id), sql`${schema.spSettings.purgeAfter} IS NULL`));
    }
    await recordAudit(ctx.tx, ctx, { action: 'firm.closed', entity: 'firm', entityId: ctx.firmId, after: { purge_after: purgeAfter.toISOString(), sps: sps.length } });
  }

  // ── retention jobs ──────────────────────────────────────────────────────────────────────────
  async runMaintenance(now: Date = new Date()): Promise<Record<string, number>> {
    const today = sarajevoToday(now);
    return {
      exports: await this.processQueue(),
      expired: await this.expireExports(now),
      anonymized: await this.anonymizeMembers(now),
      spsPurged: await this.purgeEndedSps(now),
      firmsPurged: await this.purgeClosedFirms(now),
      billing: await this.billing.rollPeriods(today),
    };
  }

  /** READY exports older than their 24 h window are removed from storage. */
  async expireExports(now: Date): Promise<number> {
    const due = await this.db.runCrossFirm('export expiry', (tx) =>
      tx.select({ id: schema.dataExport.id, firmId: schema.dataExport.firmId, key: schema.dataExport.storageKey }).from(schema.dataExport)
        .where(and(eq(schema.dataExport.status, 'READY'), sql`${schema.dataExport.expiresAt} <= ${now.toISOString()}::timestamptz`)));
    for (const d of due) {
      if (d.key) await this.storage.delete(d.key).catch(() => undefined);
      await this.db.runInScope({ firmId: d.firmId, actor: SYSTEM }, (tx) =>
        tx.update(schema.dataExport).set({ status: 'EXPIRED', storageKey: null, updatedAt: now }).where(eq(schema.dataExport.id, d.id)));
    }
    return due.length;
  }

  /** Personal data of deleted members is replaced after `retention.member_anonymize_days`; their actions stay in the audit log. */
  async anonymizeMembers(now: Date): Promise<number> {
    return this.db.runCrossFirm('member anonymization', async (tx) => {
      const due = await tx.select({ userId: schema.userSettings.userId }).from(schema.userSettings)
        .where(and(sql`${schema.userSettings.anonymizedAt} IS NULL`, sql`${schema.userSettings.anonymizeAfter} <= ${now.toISOString()}::timestamptz`));
      for (const d of due) {
        await tx.update(schema.user).set({ name: FORMER_MEMBER, email: `deleted-${d.userId}@anonymized.invalid`, image: null, updatedAt: now }).where(eq(schema.user.id, d.userId));
        await tx.update(schema.userSettings).set({ phone: null, anonymizedAt: now, updatedAt: now }).where(eq(schema.userSettings.userId, d.userId));
      }
      return due.length;
    });
  }

  /** Ended SPs whose retention period is over (business 19.6). */
  async purgeEndedSps(now: Date): Promise<number> {
    const due = await this.db.runCrossFirm('sp retention purge', (tx) =>
      tx.select({ firmId: schema.spSettings.firmId, spId: schema.spSettings.spId }).from(schema.spSettings)
        .where(sql`${schema.spSettings.purgeAfter} <= ${now.toISOString()}::timestamptz`));
    for (const d of due) {
      await this.db.runInScope({ firmId: d.firmId, actor: SYSTEM }, (tx) => this.purgeSp(tx, d.firmId, d.spId, SYSTEM, 'retention-job'));
    }
    return due.length;
  }

  /** After the grace period a closed firm loses its team, settings and accounts; its owners keep read-only access to the books. */
  async purgeClosedFirms(now: Date): Promise<number> {
    const due = await this.db.runCrossFirm('firm retention purge', (tx) =>
      tx.select({ firmId: schema.firmSettings.firmId }).from(schema.firmSettings)
        .where(and(sql`${schema.firmSettings.purgedAt} IS NULL`, sql`${schema.firmSettings.purgeAfter} <= ${now.toISOString()}::timestamptz`)));
    for (const d of due) {
      await this.db.runInScope({ firmId: d.firmId, actor: SYSTEM }, async (tx) => {
        await tx.delete(schema.invitation).where(eq(schema.invitation.firmId, d.firmId));
        await tx.delete(schema.firmMember).where(and(eq(schema.firmMember.firmId, d.firmId), sql`${schema.firmMember.role} <> 'OWNER'`));
        await tx.delete(schema.firmBankAccount).where(eq(schema.firmBankAccount.firmId, d.firmId));
        await tx.update(schema.firmSettings).set({ purgedAt: now, updatedAt: now }).where(eq(schema.firmSettings.firmId, d.firmId));
        await recordAudit(tx, { firmId: d.firmId, actor: SYSTEM, requestId: 'retention-job' }, { action: 'firm.purged', entity: 'firm', entityId: d.firmId });
      });
    }
    return due.length;
  }
}

const slug = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'export';
