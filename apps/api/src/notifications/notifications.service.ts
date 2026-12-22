import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  firmActionUrl, NOTIFICATION_CATALOGUE, NOTIFICATION_TYPES, OPEN_STATE_NOTIFICATION_TYPES, type ListInput, type ListOutput, type NotificationRow, type NotificationType, type Recipient, type Severity,
} from '@sp/contracts';
import { queryList, schema, sql, type Database, type FieldDef, type ListSpec, type Tx } from '@sp/db';
import { notificationEmail, renderHtml } from '@sp/email';
import { translate, type MessageKey } from '@sp/messages';
import type { Env } from '../env';
import { EVENT_HUB, type EventHub } from '../statements/ports';
import { EMAIL, DATABASE, ENV } from '../platform/tokens';
import { deliverMail, type EmailAttachment, type EmailTransport } from '../platform/email';
import type { ScopedContext } from '../platform/operations';
import { firmMailLogo } from '../platform/firm-logo';

const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });
const LIST: ListSpec = {
  idExpr: sql`notification.id`,
  defaultSort: [{ field: 'created_at', direction: 'desc' }],
  fields: {
    created_at: f({ type: 'date', pgType: 'date', expr: sql`notification.created_at`, sortable: true }),
    type: f({ type: 'enum', pgType: 'text', expr: sql`notification.type`, sortExpr: sql`notification.type`, sortable: true }),
    severity: f({ type: 'enum', pgType: 'text', expr: sql`notification.severity`, sortExpr: sql`notification.severity`, sortable: true }),
    status: f({ type: 'enum', pgType: 'text', expr: sql`notification.status`, sortExpr: sql`notification.status`, sortable: true }),
    due_date: f({ type: 'date', pgType: 'date', expr: sql`notification.due_date`, sortable: true }),
    sp_id: f({ type: 'enum', pgType: 'text', expr: sql`notification.sp_id::text` }),
  },
};

export type EmitInput = {
  firmId: string;
  spId?: string | null;
  type: NotificationType;
  params?: Record<string, string | number>;
  /** One notification per event per recipient and channel (business 18.1). */
  dedupeKey: string;
  actionUrl?: string;
  dueDate?: string;
  /** Recipient `U`: the named users. */
  userIds?: string[];
};

type Target = { userId: string | null; email: string; inApp: boolean; wantsEmail: boolean };

/**
 * One notification engine (business 18): resolves recipients from the catalogue, applies each recipient's
 * preferences, writes the in-app and email rows once per dedupe key, sends the email through the `EmailTransport`
 * port and tells open browsers over the event hub. It runs in its own firm-scoped transaction so an SP user's request
 * (which cannot read the team) can still notify the owners.
 */
/** For a firm member the open-state types are in "Čeka vas", not in the bell; an SP user (no "Čeka vas") still sees them. */
function hideOpenStates(ctx: ScopedContext, column: ReturnType<typeof sql>) {
  if (ctx.role === 'SP_USER') return sql``;
  return sql` AND ${column} NOT IN (${sql.join(OPEN_STATE_NOTIFICATION_TYPES.map((t) => sql`${t}`), sql`, `)})`;
}

type Mail = { id: string; to: string; subject: string; text: string; html: string; attachments?: EmailAttachment[] };

@Injectable()
export class NotificationsService {
  private readonly log = new Logger('Notifications');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(EMAIL) private readonly mail: EmailTransport,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
  ) {}

  private readonly silence = new AsyncLocalStorage<true>();

  /** Runs `fn` without sending or storing any notification it causes: work on old data that nobody should be told about. */
  muted<T>(fn: () => Promise<T>): Promise<T> {
    return this.silence.run(true, fn);
  }

  /** Best effort: a failed notification is logged and never fails the business action that caused it. */
  async emit(p: EmitInput): Promise<void> {
    if (this.silence.getStore()) return;
    try {
      const sent = await this.db.runInScope({ firmId: p.firmId, actor: { type: 'system', id: null } }, (tx) => this.write(tx, p));
      for (const m of sent.mails) {
        await deliverMail(this.mail, { to: m.to, subject: m.subject, text: m.text, html: m.html, ...(m.attachments ? { attachments: m.attachments } : {}), category: 'notification', idempotencyKey: `notification:${m.id}` }).then(
          (r) => this.db.runInScope({ firmId: p.firmId, actor: { type: 'system', id: null } }, (tx) => tx.execute(sql`UPDATE notification SET sent_at = now(), provider_message_id = ${r.id ?? null} WHERE id = ${m.id}`)),
          (err: unknown) => this.log.warn(`email for notification ${m.id} failed: ${err instanceof Error ? err.message : String(err)}`),
        );
      }
      if (sent.inApp > 0) this.hub.publish({ firmId: p.firmId, spId: p.spId ?? '' }, { type: 'notification', entity: 'notification', id: p.dedupeKey, status: 'UNREAD' });
    } catch (err) {
      this.log.error(`notification ${p.type} failed: ${err instanceof Error ? err.stack : String(err)}`);
    }
  }

  /** Message of a type in a locale: `notifications.type.<type>.title|body`. Rendered in `ba` for the stored copy. */
  render(type: NotificationType, params: Record<string, string | number>, locale: 'ba' | 'en' = 'ba'): { title: string; body: string } {
    return {
      title: translate(locale, `notifications.type.${type}.title` as MessageKey, params),
      body: translate(locale, `notifications.type.${type}.body` as MessageKey, params),
    };
  }

  private async targets(tx: Tx, p: EmitInput): Promise<Target[]> {
    const entry = NOTIFICATION_CATALOGUE[p.type];
    const wanted = new Set<Recipient>(entry.recipients);
    const users = new Map<string, Target>();
    const emails: Target[] = [];
    const addUsers = async (rows: { id: string; email: string }[]) => {
      for (const u of rows) if (!users.has(u.id)) users.set(u.id, { userId: u.id, email: u.email, inApp: entry.inApp, wantsEmail: entry.email });
    };
    const owners = async () => (await tx.execute(sql`SELECT u.id, u.email FROM firm_member m JOIN "user" u ON u.id = m.user_id WHERE m.firm_id = ${p.firmId} AND m.role = 'OWNER' AND m.status = 'ACTIVE'`)).rows as { id: string; email: string }[];
    // Named users are the whole audience: they replace the role-based recipients of the catalogue.
    if (p.userIds) wanted.clear();
    if (p.userIds?.length) {
      await addUsers((await tx.execute(sql`SELECT id, email FROM "user" WHERE id IN (${sql.join(p.userIds.map((id) => sql`${id}::uuid`), sql`, `)})`)).rows as { id: string; email: string }[]);
    }
    if (wanted.has('A')) {
      const a = p.spId
        ? (await tx.execute(sql`SELECT u.id, u.email FROM sp_assignment a JOIN firm_member m ON m.user_id = a.user_id AND m.firm_id = a.firm_id JOIN "user" u ON u.id = a.user_id
            WHERE a.sp_id = ${p.spId} AND a.firm_id = ${p.firmId} AND m.status = 'ACTIVE'`)).rows as { id: string; email: string }[]
        : [];
      // An SP nobody is assigned to is the owners' business.
      await addUsers(a.length > 0 ? a : await owners());
    }
    if (wanted.has('O')) await addUsers(await owners());
    if (wanted.has('S') && p.spId) {
      // An SP with a login is a recipient like a member; one without is reached by email only (business 18.1).
      const login = (await tx.execute(sql`SELECT u.id, u.email FROM sp_user s JOIN "user" u ON u.id = s.user_id WHERE s.sp_id = ${p.spId} AND s.firm_id = ${p.firmId}`)).rows as { id: string; email: string }[];
      if (login.length > 0) await addUsers(login);
      else {
        const c = (await tx.execute(sql`SELECT contact_email FROM sp WHERE id = ${p.spId} AND firm_id = ${p.firmId}`)).rows[0] as { contact_email: string | null } | undefined;
        if (c?.contact_email && entry.email) emails.push({ userId: null, email: c.contact_email, inApp: false, wantsEmail: true });
      }
    }
    // Preferences: the type × channel matrix of each user (business 18.3).
    const list = [...users.values()];
    if (list.length > 0) {
      const prefs = (await tx.execute(sql`SELECT user_id AS "userId", in_app AS "inApp", email FROM notification_preference
        WHERE firm_id = ${p.firmId} AND type = ${p.type} AND user_id IN (${sql.join(list.map((t) => sql`${t.userId}::uuid`), sql`, `)})`)).rows as { userId: string; inApp: boolean; email: boolean }[];
      for (const pref of prefs) {
        const t = users.get(pref.userId);
        if (t) { t.inApp = pref.inApp; t.wantsEmail = pref.email; }
      }
    }
    for (const t of list) if (entry.severity === 'CRITICAL') t.inApp = true;
    return [...list, ...emails];
  }

  private async write(tx: Tx, p: EmitInput): Promise<{ inApp: number; mails: Mail[] }> {
    const entry = NOTIFICATION_CATALOGUE[p.type];
    const params = p.params ?? {};
    const { title, body } = this.render(p.type, params);
    const base = {
      firmId: p.firmId, spId: p.spId ?? null, type: p.type, severity: entry.severity as Severity, title, body, params,
      actionUrl: p.actionUrl ?? null, dueDate: p.dueDate ?? null, dedupeKey: p.dedupeKey,
    };
    let inApp = 0;
    const mails: Mail[] = [];
    let brand: Awaited<ReturnType<typeof firmMailLogo>> | null = null;
    const origin = this.env.WEB_ORIGINS[0] ?? '';
    const targets = await this.targets(tx, p);
    // A firm member's email link opens in place on the firm screens (UI-09); an SP user's goes to their own page.
    const ids = targets.flatMap((t) => (t.userId ? [t.userId] : []));
    const members = new Set(ids.length === 0 ? [] : ((await tx.execute(sql`SELECT user_id AS "userId" FROM firm_member
      WHERE firm_id = ${p.firmId} AND status = 'ACTIVE' AND user_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`)).rows as { userId: string }[]).map((r) => r.userId));
    for (const t of targets) {
      if (t.inApp && t.userId) {
        const r = await tx.insert(schema.notification).values({ ...base, recipientUserId: t.userId, channel: 'IN_APP', status: 'UNREAD' }).onConflictDoNothing().returning({ id: schema.notification.id });
        inApp += r.length;
      }
      if (t.wantsEmail) {
        const r = await tx.insert(schema.notification).values({
          ...base, recipientUserId: t.userId, recipientEmail: t.userId ? null : t.email, channel: 'EMAIL', status: 'READ',
        }).onConflictDoNothing().returning({ id: schema.notification.id });
        if (r[0]) {
          const quiet = entry.severity === 'CRITICAL' || p.type.startsWith('security_') || p.type.startsWith('payment_');
          const link = p.actionUrl && t.userId && members.has(t.userId) ? firmActionUrl(p.actionUrl) : p.actionUrl;
          const composed = notificationEmail({ title, body, actionUrl: link ? `${origin}${link}` : null, settingsUrl: quiet ? null : `${origin}/notifications` }, 'ba');
          // An SP user (or the SP's contact address) hears from its firm: the firm's logo when it has one.
          const toSp = !(t.userId && members.has(t.userId));
          if (toSp && brand === null) brand = await firmMailLogo(tx, p.firmId);
          const logo = toSp ? brand ?? undefined : undefined;
          mails.push({ id: r[0].id, to: t.email, subject: composed.subject, text: composed.text, html: await renderHtml(composed, 'ba', { logo: logo?.logo }), ...(logo ? { attachments: [logo.attachment] } : {}) });
        }
      }
    }
    return { inApp, mails };
  }

  /** Statement parsing finished or failed: tells the uploader (business 18.2 `statement_parsed`, `statement_failed`). */
  async statementUpload(u: { firmId: string; spId: string; id: string }, outcome: 'COMPLETED' | 'FAILED', info: { statements?: number; reason?: string } = {}): Promise<void> {
    const row = await this.db.runInScope({ firmId: u.firmId, actor: { type: 'system', id: null } }, async (tx) =>
      (await tx.execute(sql`SELECT created_by AS "by", file_name AS "file" FROM statement_upload WHERE id = ${u.id}`)).rows[0] as { by: string | null; file: string } | undefined);
    if (!row?.by) return;
    await this.emit({
      firmId: u.firmId, spId: u.spId, type: outcome === 'COMPLETED' ? 'statement_parsed' : 'statement_failed', userIds: [row.by],
      params: { file: row.file, count: info.statements ?? 0, reason: info.reason ?? '' }, dedupeKey: `statement_upload:${u.id}:${outcome}`,
      // Parsed: its lines are the next step. Failed: upload again. A firm member gets either in place (`firmActionUrl`).
      actionUrl: outcome === 'COMPLETED' ? `/sp/${u.spId}/statements` : `/sp/${u.spId}/statement-files`,
    });
  }

  /** "An obligation paid → its open reminders become DONE" (business 18.1): by dedupe-key prefix, e.g. `contrib_due:{sp}:`. */
  async resolve(firmId: string, dedupePrefix: string): Promise<number> {
    return this.db.runInScope({ firmId, actor: { type: 'system', id: null } }, async (tx) => {
      const r = await tx.execute(sql`UPDATE notification SET status = 'DONE', version = version + 1, updated_at = now()
        WHERE firm_id = ${firmId} AND channel = 'IN_APP' AND status IN ('UNREAD','READ') AND left(dedupe_key, ${dedupePrefix.length}) = ${dedupePrefix}`);
      return r.rowCount ?? 0;
    });
  }

  /* ---------------- the signed-in user's inbox ---------------- */

  list(ctx: ScopedContext, input: ListInput): Promise<ListOutput<NotificationRow>> {
    return queryList(ctx.tx, LIST, input, {
      select: sql`notification.id, notification.type, notification.severity, notification.title, notification.body, notification.params, notification.action_url,
        notification.due_date::text AS due_date, notification.status, notification.sp_id, notification.created_at, notification.version,
        (SELECT name FROM sp WHERE sp.id = notification.sp_id) AS sp_name`,
      from: sql`FROM notification`,
      where: sql`notification.recipient_user_id = ${ctx.user.id} AND notification.channel = 'IN_APP' AND notification.status <> 'DISMISSED'
        AND (notification.expires_at IS NULL OR notification.expires_at > now())${hideOpenStates(ctx, sql`notification.type`)}`,
      mapRow: (r) => ({
        id: String(r['id']), type: r['type'] as NotificationType, severity: r['severity'] as Severity, title: String(r['title']), body: String(r['body']),
        params: (r['params'] ?? {}) as NotificationRow['params'], action_url: r['action_url'] ? String(r['action_url']) : null,
        due_date: r['due_date'] ? String(r['due_date']) : null, status: r['status'] as NotificationRow['status'], sp_id: r['sp_id'] ? String(r['sp_id']) : null,
        sp_name: r['sp_name'] ? String(r['sp_name']) : null, created_at: new Date(r['created_at'] as string).toISOString(), version: Number(r['version']),
      }),
    });
  }

  async unread(ctx: ScopedContext): Promise<{ unread: number; critical: number }> {
    const r = await ctx.tx.execute(sql`SELECT count(*)::int AS unread, (count(*) FILTER (WHERE severity = 'CRITICAL'))::int AS critical FROM notification
      WHERE recipient_user_id = ${ctx.user.id} AND channel = 'IN_APP' AND status = 'UNREAD' AND (expires_at IS NULL OR expires_at > now())${hideOpenStates(ctx, sql`type`)}`);
    const row = r.rows[0] as { unread: number; critical: number };
    return { unread: Number(row.unread), critical: Number(row.critical) };
  }

  /** The user reads or dismisses; `DONE` is only the system's, when the cause is fixed (`resolve`). */
  async mark(ctx: ScopedContext, action: 'READ' | 'DISMISS', ids?: string[]): Promise<{ unread: number; critical: number }> {
    const status = action === 'READ' ? 'READ' : 'DISMISSED';
    const from = action === 'READ' ? sql`status = 'UNREAD'` : sql`status <> ${status}`;
    const only = ids ? sql`AND id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
    await ctx.tx.execute(sql`UPDATE notification SET status = ${status}, read_at = coalesce(read_at, now()), version = version + 1, updated_at = now()
      WHERE recipient_user_id = ${ctx.user.id} AND channel = 'IN_APP' AND ${from} ${only}`);
    return this.unread(ctx);
  }

  async preferences(ctx: ScopedContext) {
    const rows = (await ctx.tx.execute(sql`SELECT type, in_app AS "inApp", email FROM notification_preference WHERE firm_id = ${ctx.firmId} AND user_id = ${ctx.user.id}`)).rows as { type: string; inApp: boolean; email: boolean }[];
    const byType = new Map(rows.map((r) => [r.type, r]));
    return {
      items: NOTIFICATION_TYPES.map((type) => {
        const e = NOTIFICATION_CATALOGUE[type];
        const p = byType.get(type);
        const locked = e.severity === 'CRITICAL';
        return { type, severity: e.severity as Severity, in_app: locked ? true : (p?.inApp ?? e.inApp), in_app_locked: locked, email: p?.email ?? e.email, email_available: true };
      }),
    };
  }

  async setPreferences(ctx: ScopedContext, items: { type: NotificationType; in_app?: boolean | undefined; email?: boolean | undefined }[]) {
    const current = new Map((await this.preferences(ctx)).items.map((i) => [i.type, i]));
    for (const it of items) {
      const cur = current.get(it.type)!;
      const inApp = cur.in_app_locked ? true : (it.in_app ?? cur.in_app);
      const email = it.email ?? cur.email;
      await ctx.tx.insert(schema.notificationPreference).values({ firmId: ctx.firmId, userId: ctx.user.id, type: it.type, inApp, email })
        .onConflictDoUpdate({ target: [schema.notificationPreference.firmId, schema.notificationPreference.userId, schema.notificationPreference.type], set: { inApp, email, updatedAt: new Date() } });
    }
    return this.preferences(ctx);
  }

  /* ---------------- daily digest (business 18.2, AC-18.2) ---------------- */

  /**
   * `review_items_waiting`: one notification and one email per accountant listing every assigned SP with open review
   * items. Idempotent per user and day (dedupe key), so a scheduler may call it as often as it likes.
   */
  async runReviewDigest(day: string = new Date().toISOString().slice(0, 10)): Promise<number> {
    const firms = await this.db.runCrossFirm('notification digest: list firms', async (tx) => (await tx.execute(sql`SELECT id FROM firm`)).rows as { id: string }[]);
    let sent = 0;
    for (const firm of firms) {
      const perUser = await this.db.runInScope({ firmId: firm.id, actor: { type: 'system', id: null } }, async (tx) => {
        const r = await tx.execute(sql`SELECT a.user_id AS "userId", s.name AS sp, count(*)::int AS n
          FROM statement_line l JOIN sp s ON s.id = l.sp_id JOIN sp_assignment a ON a.sp_id = l.sp_id AND a.firm_id = l.firm_id
          JOIN firm_member m ON m.user_id = a.user_id AND m.firm_id = a.firm_id AND m.status = 'ACTIVE'
          WHERE l.firm_id = ${firm.id} AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION') GROUP BY a.user_id, s.name ORDER BY s.name`);
        const map = new Map<string, { sp: string; n: number }[]>();
        for (const row of r.rows as { userId: string; sp: string; n: number }[]) map.set(row.userId, [...(map.get(row.userId) ?? []), { sp: row.sp, n: Number(row.n) }]);
        return map;
      });
      for (const [userId, sps] of perUser) {
        await this.emit({
          firmId: firm.id, type: 'review_items_waiting', userIds: [userId], dedupeKey: `review_digest:${userId}:${day}`, actionUrl: '/overview',
          params: { count: sps.reduce((s, x) => s + x.n, 0), sps: sps.length, list: sps.map((x) => `${x.sp} (${x.n})`).join(', ') },
        });
        sent++;
      }
    }
    return sent;
  }
}
