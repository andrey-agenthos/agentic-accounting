import { Inject, Injectable, Logger } from '@nestjs/common';
import { Database as Db, schema, sql } from '@sp/db';
import { NotificationsService } from '../notifications/notifications.service';
import { DATABASE } from '../platform/tokens';

/** The subset of a Resend webhook event the platform reads (https://resend.com/docs/dashboard/webhooks/event-types). */
export type ResendEvent = {
  type: string;
  created_at?: string;
  data?: { email_id?: string; to?: string[] | string; bounce?: { type?: string; subType?: string; message?: string } };
};

type Row = Record<string, unknown>;

/**
 * Applies provider events (business 17.2.5, 18, 8.4): a bounce or complaint marks the message in whichever log holds its
 * provider id (invoice email timeline, obligations email run, notification), a permanent bounce or a complaint puts the
 * address on the suppression list, and a bounced obligations email tells the firm. Platform-level: runs with the system
 * role because the event names a provider id, not a firm.
 */
@Injectable()
export class EmailEventsService {
  private readonly log = new Logger('EmailEvents');
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  async handle(eventId: string, event: ResendEvent): Promise<'applied' | 'duplicate' | 'ignored'> {
    const providerId = event.data?.email_id ?? null;
    const recipients = (Array.isArray(event.data?.to) ? event.data.to : event.data?.to ? [event.data.to] : []).map((a) => a.trim().toLowerCase());
    const bounced = event.type === 'email.bounced';
    const complained = event.type === 'email.complained';
    const failed = event.type === 'email.failed';
    const permanent = bounced && (event.data?.bounce?.type ?? 'Permanent').toLowerCase() === 'permanent';
    const reason = (bounced ? (event.data?.bounce?.message ?? 'bounced') : complained ? 'complaint' : 'failed').slice(0, 300);

    const outcome = await this.db.runCrossFirm('email provider event', async (tx) => {
      const inserted = await tx.insert(schema.emailEvent).values({
        id: eventId, type: event.type, providerMessageId: providerId, recipients, payload: event as never,
      }).onConflictDoNothing().returning({ id: schema.emailEvent.id });
      if (inserted.length === 0) return { status: 'duplicate' as const, bouncedObligations: [] as Row[] };

      if (permanent || complained) {
        for (const address of recipients) {
          await tx.insert(schema.emailSuppression).values({ address, reason: complained ? 'COMPLAINT' : 'BOUNCE', eventId })
            .onConflictDoNothing();
        }
      }
      let bouncedObligations: Row[] = [];
      if (providerId && (bounced || complained || failed)) {
        await tx.execute(sql`UPDATE invoice_email SET status = 'BOUNCED', error = ${reason}, version = version + 1, updated_at = now()
          WHERE provider_id = ${providerId} AND status = 'SENT'`);
        await tx.execute(sql`UPDATE notification SET bounced_at = now(), version = version + 1, updated_at = now()
          WHERE provider_message_id = ${providerId} AND bounced_at IS NULL`);
        bouncedObligations = (await tx.execute(sql`UPDATE obligation_email SET bounced_at = now(), last_error = ${reason}, version = version + 1, updated_at = now()
          WHERE provider_message_id = ${providerId} AND bounced_at IS NULL
          RETURNING id, firm_id, sp_id, period, (SELECT name FROM sp WHERE sp.id = obligation_email.sp_id) AS sp_name`)).rows as Row[];
      }
      if (providerId && event.type === 'email.opened') {
        await tx.execute(sql`UPDATE obligation_email SET opened_at = now() WHERE provider_message_id = ${providerId} AND opened_at IS NULL`);
      }
      return { status: 'applied' as const, bouncedObligations };
    });

    for (const o of outcome.bouncedObligations) {
      await this.notifications.emit({
        firmId: String(o['firm_id']), spId: String(o['sp_id']), type: 'obligations_email_failed', dedupeKey: `obl_email_bounced:${String(o['id'])}`,
        params: { sp: String(o['sp_name'] ?? ''), month: String(o['period']) }, actionUrl: `/monthly-obligations?month=${String(o['period'])}`,
      });
    }
    return outcome.status;
  }
}
