import { z } from 'zod';
import { IdSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

/** Notifications (business 18): one engine in the app, a catalogue, channels, recipients and preferences. */

export const SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const NOTIFICATION_STATUSES = ['UNREAD', 'READ', 'DONE', 'DISMISSED'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];
export const NOTIFICATION_CHANNELS = ['IN_APP', 'EMAIL'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
/** A = the SP's assigned accountants, O = firm owners, S = the SP contact email, U = one named user (business 18.2). */
export type Recipient = 'A' | 'O' | 'S' | 'U';

export type CatalogueEntry = { severity: Severity; recipients: readonly Recipient[]; inApp: boolean; email: boolean; due?: boolean };
const c = (severity: Severity, recipients: readonly Recipient[], inApp: boolean, email: boolean, due = false): CatalogueEntry => ({ severity, recipients, inApp, email, ...(due ? { due } : {}) });

/** The catalogue of business 18.2 with its default channels. The title and body are message keys `notifications.type.<type>.title|body`. */
export const NOTIFICATION_CATALOGUE = {
  review_items_waiting: c('INFO', ['A'], true, true),
  statement_parsed: c('INFO', ['U'], true, false),
  statement_failed: c('WARNING', ['U'], true, true),
  statement_missing: c('WARNING', ['A'], true, true),
  month_reopened: c('WARNING', ['A'], true, false),
  obligations_ready: c('INFO', ['A'], true, true),
  obligations_email_not_sent: c('WARNING', ['A', 'O'], true, true),
  obligations_email_failed: c('CRITICAL', ['A'], true, true),
  obligation_due_soon: c('WARNING', ['A', 'S'], true, false, true),
  obligation_late: c('CRITICAL', ['A', 'S'], true, true, true),
  obligation_changed_after_email: c('WARNING', ['A'], true, false),
  limit_threshold: c('WARNING', ['A', 'O'], true, true),
  limit_projection_over: c('WARNING', ['A'], true, false),
  limit_exceeded: c('CRITICAL', ['A', 'O', 'S'], true, true),
  invoice_overdue: c('INFO', ['A'], true, false),
  invoice_paid: c('INFO', ['A'], true, true),
  large_unknown_inflow: c('WARNING', ['A'], true, true),
  annual_1011_due: c('WARNING', ['A', 'S'], true, true, true),
  annual_return_due: c('WARNING', ['A'], true, true, true),
  salary_config_missing: c('CRITICAL', ['O'], true, true),
  config_changed: c('INFO', ['O'], true, false),
  ocr_credits_low: c('WARNING', ['O'], true, true),
  ocr_credits_empty: c('WARNING', ['O'], true, true),
  statement_quota_low: c('WARNING', ['O'], true, false),
  member_invited: c('INFO', ['U'], false, true),
  member_joined: c('INFO', ['O'], true, false),
  trial_ending: c('WARNING', ['O'], true, true, true),
  payment_failed: c('CRITICAL', ['O'], true, true),
  subscription_renewal: c('INFO', ['O'], true, true),
  subscription_cancelled: c('INFO', ['O'], true, true),
  email_held: c('INFO', ['A', 'O'], true, false),
  security_new_login: c('WARNING', ['U'], false, true),
} as const satisfies Record<string, CatalogueEntry>;
export type NotificationType = keyof typeof NOTIFICATION_CATALOGUE;

/**
 * Types that describe a state "Čeka vas" already shows as an open item (tech 13). In the app a firm member sees them
 * there, not in the bell: they are neither listed nor counted for anyone but an SP user, who has no "Čeka vas". Emails and
 * the digest are unchanged. Types whose action source is not built yet (a change after the email, the 80/90 % limit
 * warnings, credits, quota, trial, payments) stay in the bell, otherwise the signal would be lost.
 */
export const OPEN_STATE_NOTIFICATION_TYPES = [
  'review_items_waiting', 'statement_missing', 'obligations_email_failed', 'obligation_due_soon', 'obligation_late', 'limit_exceeded', 'email_held',
] as const satisfies readonly NotificationType[];
export const isOpenStateNotification = (type: string): boolean => (OPEN_STATE_NOTIFICATION_TYPES as readonly string[]).includes(type);
export const NOTIFICATION_TYPES = Object.keys(NOTIFICATION_CATALOGUE) as NotificationType[];
export const NotificationTypeSchema = z.enum(NOTIFICATION_TYPES as [NotificationType, ...NotificationType[]]);

/** The entrepreneur page an `action_url` names → the in-place task that fixes it on a firm page (tech 11.15, UI-09). */
const SECTION_TASK: Record<string, string> = { statements: 'lines', review: 'lines', 'statement-files': 'statement.upload' };

/**
 * Where a firm member lands for a notification's `action_url`. The stored URL stays the entrepreneur's own page (an SP
 * user follows it as it is); a firm member never leaves the firm screens: `/sp/<id>/<page>` opens the entrepreneur panel,
 * with the matching task on top, over "Obavještenja". Older held-mail links go to "Čeka vas"; older credit links (there is
 * no Krediti screen, business 9.5) go to Pretplata, where scanned pages are shown.
 */
export function firmActionUrl(url: string): string {
  const sp = /^\/sp\/([^/?#]+)(?:\/([^/?#]+))?/.exec(url);
  if (sp) {
    const task = sp[2] ? SECTION_TASK[sp[2]] : undefined;
    return `/notifications?sp=${sp[1]}${task ? `&task=${task}` : ''}`;
  }
  if (/^\/email-inbox\?tab=held(&|$)/i.test(url)) return '/attention?tab=email';
  if (/^(\/settings)?\/credits(\/|\?|#|$)/.test(url)) return '/settings/subscription';
  return url;
}

export const NotificationRowSchema = z.object({
  id: IdSchema,
  type: NotificationTypeSchema,
  severity: z.enum(SEVERITIES),
  title: z.string(),
  body: z.string(),
  /** Message params: the app re-renders title and body in the viewer's locale from `type` + `params`. */
  params: z.record(z.string(), z.union([z.string(), z.number()])),
  action_url: z.string().nullable(),
  due_date: z.string().nullable(),
  status: z.enum(NOTIFICATION_STATUSES),
  sp_id: IdSchema.nullable(),
  sp_name: z.string().nullable(),
  created_at: z.string(),
  version: z.number().int(),
});
export type NotificationRow = z.infer<typeof NotificationRowSchema>;

export const NOTIFICATION_LIST_FIELDS = {
  created_at: { type: 'date', sortable: true, filterable: true },
  type: { type: 'enum', sortable: true, filterable: true },
  severity: { type: 'enum', sortable: true, filterable: true },
  status: { type: 'enum', sortable: true, filterable: true },
  due_date: { type: 'date', sortable: true, filterable: true },
  sp_id: { type: 'enum', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

export const UnreadSchema = z.object({ unread: z.number().int(), critical: z.number().int() });

export const MarkSchema = z.object({
  /** Read or dismiss only: a notification is news, the work itself is resolved in "Čeka vas". `DONE` is set by the system when the cause is fixed. */
  action: z.enum(['READ', 'DISMISS']),
  /** Omit to apply to everything unread ("Označi sve kao pročitano"). */
  ids: z.array(IdSchema).min(1).max(200).optional(),
});

export const PreferenceRowSchema = z.object({
  type: NotificationTypeSchema,
  severity: z.enum(SEVERITIES),
  /** In-app is always on for CRITICAL (business 18.3). */
  in_app: z.boolean(), in_app_locked: z.boolean(),
  email: z.boolean(),
  /** The type has an email channel at all in the catalogue. */
  email_available: z.boolean(),
});
export const PreferencesOutputSchema = z.object({ items: z.array(PreferenceRowSchema) });
export const SetPreferencesSchema = z.object({
  items: z.array(z.object({ type: NotificationTypeSchema, in_app: z.boolean().optional(), email: z.boolean().optional() })).min(1).max(60),
});

export const notificationsList = defineOperation({
  name: 'notifications.list', method: 'POST', path: '/firm/notifications/query', scope: 'firm', permission: 'notifications:use',
  body: ListInputSchema, output: listOutputSchema(NotificationRowSchema), read: true, errors: ['FORBIDDEN'],
});
export const notificationsUnread = defineOperation({
  name: 'notifications.unread', method: 'GET', path: '/firm/notifications/unread', scope: 'firm', permission: 'notifications:use',
  output: UnreadSchema, read: true, errors: ['FORBIDDEN'],
});
export const notificationsMark = defineOperation({
  name: 'notifications.mark', method: 'POST', path: '/firm/notifications/mark', scope: 'firm', permission: 'notifications:use',
  body: MarkSchema, output: UnreadSchema, read: false, errors: ['VALIDATION_FAILED', 'FORBIDDEN'], events: ['notification.marked'],
});
export const notificationsPreferences = defineOperation({
  name: 'notifications.preferences', method: 'GET', path: '/firm/notifications/preferences', scope: 'firm', permission: 'notifications:use',
  output: PreferencesOutputSchema, read: true, errors: ['FORBIDDEN'],
});
export const notificationsSetPreferences = defineOperation({
  name: 'notifications.set_preferences', method: 'PUT', path: '/firm/notifications/preferences', scope: 'firm', permission: 'notifications:use',
  body: SetPreferencesSchema, output: PreferencesOutputSchema, read: false, errors: ['VALIDATION_FAILED', 'FORBIDDEN'], events: ['notification.preferences_changed'],
});
