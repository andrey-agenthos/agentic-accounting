import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { asc, inArray, schema, sql, type Database, type Tx } from '@sp/db';
import { runsBackground, type Env } from '../env';
import { recordAudit } from '../platform/audit';
import { DATABASE, ENV } from '../platform/tokens';
import { DOCUMENT_PARSER, EVENT_HUB, type DocumentParser, type EventHub, type ParsedStatement } from '../statements/ports';
import { StatementProcessor, type ImportedStatement } from '../statements/processing/statement-processor';
import { EmailIntakeService } from './email-intake.service';
import { EmailMessagesService } from './email-messages.service';

type Pending = { id: string; firmId: string; jobId: string; receivedAt: Date };
type Message = typeof schema.emailMessage.$inferSelect;

/** After this long a job that never finished is given up (VorxOS keeps nothing that long anyway). */
const GIVE_UP_MS = 3 * 86_400_000;
/**
 * Which reading of VorxOS results a message was finished with (`import_note.reader`). Raise it when a fix makes results
 * readable that were not: messages an older reader gave up on are then read once more by themselves.
 */
const READER = 2;
const digits = (s: string) => s.replace(/\D/g, '');

/**
 * Bank statements that came by email (tech 12.3 steps 1-5, business 25.5). When VorxOS imports an email it makes a job; this
 * reads the finished job, routes each statement to an SP of the firm and imports it like an upload (`statement_upload` with
 * `source = EMAIL`, then the same import and matching as an uploaded file).
 *
 * Routing, in order: the sender is bound to an SP (an `EMAIL` or `DOMAIN` rule with an SP, business 25.5); else the
 * statement's account number or IBAN belongs to exactly one SP of the firm. A statement nobody owns is not imported: the email
 * shows "Nije dodijeljeno" with the account numbers, and once an SP has the account the job is read again. (Sending the mail
 * again would not help: VorxOS skips a file it already got on the same address in the last 30 days.)
 * Other documents (invoices, bills) are counted and left alone for now.
 */
@Injectable()
export class EmailStatementImporter implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('EmailStatementImporter');
  private timer: NodeJS.Timeout | undefined;
  private provisioner: NodeJS.Timeout | undefined;
  private purger: NodeJS.Timeout | undefined;
  private requeuer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(DOCUMENT_PARSER) private readonly parser: DocumentParser,
    @Inject(StatementProcessor) private readonly processor: StatementProcessor,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
    @Inject(EmailIntakeService) private readonly intake: EmailIntakeService,
    @Inject(EmailMessagesService) private readonly messages: EmailMessagesService,
  ) {}

  onModuleInit(): void {
    // Same switch as the statement queue: the process that does background work polls (tests call `tick()`).
    if (this.env.STATEMENT_WORKER === 'on' && this.env.NODE_ENV !== 'test' && !!this.env.DATABASE_SYSTEM_URL && runsBackground(this.env)) {
      this.timer = setInterval(() => void this.tick(), 15_000).unref();
      // Firm addresses not at VorxOS yet (new, failed, or from before the connection): soon after start, then every 5 minutes.
      const again = () => void this.requeue().catch((e: unknown) => this.log.error(`reading emails again: ${String(e)}`));
      setTimeout(again, 20_000).unref();
      this.requeuer = setInterval(again, 300_000).unref();
      const provision = () => void this.intake.provisionPending().catch((e: unknown) => this.log.error(`provisioning: ${String(e)}`));
      setTimeout(provision, 20_000).unref();
      this.provisioner = setInterval(provision, 300_000).unref();
      // Files of declined mail that can no longer be approved.
      this.purger = setInterval(() => void this.messages.purgeDeclined().catch((e: unknown) => this.log.error(`purging declined mail: ${String(e)}`)), 300_000).unref();
    }
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.provisioner) clearInterval(this.provisioner);
    if (this.purger) clearInterval(this.purger);
    if (this.requeuer) clearInterval(this.requeuer);
  }

  /**
   * Reads again what may work now: messages an older reader found nothing in, and unassigned statements whose account has been
   * given to exactly one SP since. Nothing was imported from either, so nothing can be imported twice.
   */
  async requeue(): Promise<number> {
    return this.db.runCrossFirm('email statements: read again what an older reader gave up on or whose account is known now', async (tx) => {
      const old = await tx.execute(sql`UPDATE email_message SET import_state = 'PROCESSING', version = version + 1, updated_at = now()
        WHERE vorxos_job_id IS NOT NULL AND import_state IN ('NO_STATEMENT','FAILED') AND coalesce((import_note->>'reader')::int, 1) < ${READER} RETURNING id`);
      const known = await tx.execute(sql`UPDATE email_message m SET import_state = 'PROCESSING', version = version + 1, updated_at = now()
        WHERE m.vorxos_job_id IS NOT NULL AND m.import_state = 'UNASSIGNED' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(m.import_note->'unmatched_accounts') AS u(account)
          WHERE (SELECT count(DISTINCT b.sp_id) FROM bank_account b WHERE b.firm_id = m.firm_id AND b.is_active
            AND (b.iban = u.account OR b.account_number = regexp_replace(u.account, '\\D', '', 'g') OR (u.account ~ '^BA[0-9]{18}$' AND b.account_number = substr(u.account, 5)))) = 1)
        RETURNING m.id`);
      // Until 2026-12-22 VorxOS's reason for held mail was not understood and kept as OTHER. VorxOS's own log has one reason for all of it.
      await tx.execute(sql`UPDATE email_message SET reason = 'UNVERIFIED_SENDER', version = version + 1, updated_at = now()
        WHERE status IN ('HELD','DECLINED') AND reason = 'OTHER' AND received_at < '2026-12-22T12:00:00Z'`);
      return old.rows.length + known.rows.length;
    });
  }

  /** One pass over emails whose job is not read yet. Never overlaps itself. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const pending = await this.db.runCrossFirm('email statements: list emails whose VorxOS job is not read yet', async (tx) =>
        (await tx.execute(sql`SELECT id, firm_id AS "firmId", vorxos_job_id AS "jobId", received_at AS "receivedAt"
          FROM email_message WHERE import_state = 'PROCESSING' AND vorxos_job_id IS NOT NULL ORDER BY received_at LIMIT 50`)).rows as Pending[]);
      let done = 0;
      for (const p of pending) if (await this.one(p).catch((e: unknown) => { this.log.error(`email ${p.id}: ${e instanceof Error ? e.stack : String(e)}`); return false; })) done++;
      return done;
    } finally {
      this.running = false;
    }
  }

  private async one(p: Pending): Promise<boolean> {
    const tooLate = Date.now() - new Date(p.receivedAt).getTime() >= GIVE_UP_MS;
    const job = await this.parser.getEmailJob(p.jobId).catch((e: unknown) => {
      if (!tooLate) throw e; // not reachable right now: the next pass tries again
      this.log.error(`email ${p.id}: gave up reading VorxOS job ${p.jobId}: ${String(e)}`);
      return { status: 'RUNNING' as const };
    });
    if (job.status === 'RUNNING') {
      if (!tooLate) return false;
      return this.finish(p, 'FAILED', { reason: 'TIMEOUT' });
    }
    if (job.status === 'FAILED') return this.finish(p, 'FAILED', { reason: job.reason });
    if (job.statements.length === 0) return this.finish(p, 'NO_STATEMENT', { other_documents: job.otherDocuments });

    const published: ({ spId: string } & ImportedStatement)[] = [];
    const applied = await this.scoped(p.firmId, async (tx) => {
      // Locked and re-checked: two workers never import the same email twice.
      const [msg] = (await tx.execute(sql`SELECT * FROM email_message WHERE id = ${p.id} AND import_state = 'PROCESSING' FOR UPDATE SKIP LOCKED`)).rows as Record<string, unknown>[];
      if (!msg) return false;
      const from = String(msg['from_address']);
      const fromDomain = String(msg['from_domain']);
      const fileName = ((msg['attachments'] ?? []) as Message['attachments'])[0]?.filename ?? 'email.pdf';
      const bound = await this.spOfSender(tx, from, fromDomain);

      const bySp = new Map<string, ParsedStatement[]>();
      const unmatched: string[] = [];
      for (const s of job.statements) {
        const spId = bound ?? (await this.spOfAccount(tx, s));
        if (!spId) { unmatched.push(s.iban ?? s.account_number); continue; }
        bySp.set(spId, [...(bySp.get(spId) ?? []), s]);
      }
      for (const [spId, statements] of bySp) {
        const [upload] = await tx.insert(schema.statementUpload).values({
          firmId: p.firmId, spId, fileName, storageKey: `vorxos:job/${p.jobId}`, sizeBytes: 0, status: 'PROCESSING', providerJobId: p.jobId,
          source: 'EMAIL', emailMessageId: p.id, startedAt: new Date(),
        }).returning({ id: schema.statementUpload.id });
        for (const s of statements) published.push({ spId, ...(await this.processor.importStatement(tx, { firmId: p.firmId, spId, uploadId: upload!.id, fileName }, s)) });
        await tx.update(schema.statementUpload).set({ status: 'COMPLETED', statementCount: statements.length, finishedAt: new Date(), updatedAt: new Date() }).where(sql`${schema.statementUpload.id} = ${upload!.id}`);
      }
      const spIds = [...bySp.keys()];
      const names = spIds.length ? (await tx.select({ name: schema.sp.name }).from(schema.sp).where(inArray(schema.sp.id, spIds)).orderBy(asc(schema.sp.name))).map((r) => r.name) : [];
      const state = spIds.length > 0 ? 'IMPORTED' : 'UNASSIGNED';
      const note = { reader: READER, statements: published.length, sp_ids: spIds, sp_names: names, ...(unmatched.length ? { unmatched_accounts: unmatched } : {}), ...(job.otherDocuments ? { other_documents: job.otherDocuments } : {}), ...(job.failedDocuments ? { failed_documents: job.failedDocuments } : {}) };
      await tx.execute(sql`UPDATE email_message SET import_state = ${state}, import_note = ${JSON.stringify(note)}::jsonb, version = version + 1, updated_at = now() WHERE id = ${p.id}`);
      await recordAudit(tx, { firmId: p.firmId, actor: { type: 'system', id: null }, requestId: `email:${p.id}` }, {
        action: 'email_message.statements_imported', entity: 'email_message', entityId: p.id, after: { state, ...note },
      });
      return true;
    });
    for (const s of published) this.hub.publish({ firmId: p.firmId, spId: s.spId }, { type: 'statement.imported', entity: 'statement', id: s.id, status: s.status });
    return applied;
  }

  /** The SP a sender rule names (business 25.5: the first routing hint); an address rule wins over a domain rule. */
  private async spOfSender(tx: Tx, from: string, fromDomain: string): Promise<string | null> {
    const rows = (await tx.execute(sql`SELECT sp_id FROM email_sender WHERE sp_id IS NOT NULL AND ((kind = 'EMAIL' AND value = ${from}) OR (kind = 'DOMAIN' AND value = ${fromDomain}))
      ORDER BY CASE kind WHEN 'EMAIL' THEN 0 ELSE 1 END LIMIT 1`)).rows as { sp_id: string }[];
    return rows[0]?.sp_id ?? null;
  }

  /** The one SP of the firm with this account (number or IBAN, business 11.7). Two SPs with the same account: nobody. */
  private async spOfAccount(tx: Tx, s: ParsedStatement): Promise<string | null> {
    const number = digits(s.account_number);
    const iban = s.iban ? s.iban.replace(/\s+/g, '').toUpperCase() : null;
    if (!number && !iban) return null;
    const rows = (await tx.execute(sql`SELECT DISTINCT sp_id FROM bank_account WHERE is_active
      AND (${number ? sql`account_number = ${number}` : sql`false`} OR ${iban ? sql`iban = ${iban}` : sql`false`})`)).rows as { sp_id: string }[];
    return rows.length === 1 ? rows[0]!.sp_id : null;
  }

  private async finish(p: Pending, state: 'FAILED' | 'NO_STATEMENT', note: Record<string, unknown>): Promise<boolean> {
    await this.scoped(p.firmId, (tx) => tx.execute(sql`UPDATE email_message SET import_state = ${state}, import_note = ${JSON.stringify({ ...note, reader: READER })}::jsonb, version = version + 1, updated_at = now()
      WHERE id = ${p.id} AND import_state = 'PROCESSING'`));
    return true;
  }

  private scoped<T>(firmId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.runInScope({ firmId, actor: { type: 'system', id: null } }, fn);
  }
}
