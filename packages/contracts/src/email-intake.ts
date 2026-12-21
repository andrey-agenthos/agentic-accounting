import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema } from './common';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });

/** Public mail services: a domain rule for them would trust everyone (business R-25.3.2). Configurable later (`email.public_domains`). */
export const PUBLIC_EMAIL_DOMAINS: readonly string[] = [
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'aol.com', 'gmx.com', 'mail.com',
];

export const SENDER_KINDS = ['EMAIL', 'DOMAIN', 'BLOCK'] as const;
export type SenderKind = (typeof SENDER_KINDS)[number];

/** Where the address stands, from the owner's point of view. NOT_READY lists what is missing in `missing`. */
export const INTAKE_STATES = ['NOT_READY', 'WAITING', 'ACTIVE', 'PAUSED'] as const;
export const INTAKE_MISSING = ['SYNC'] as const;
export const SYNC_STATES = ['PENDING', 'SYNCED', 'FAILED'] as const;

const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const EmailSenderSchema = z.object({
  id: IdSchema,
  kind: z.enum(SENDER_KINDS),
  value: z.string(),
  sp_id: IdSchema.nullable(),
  sp_name: z.string().nullable(),
  created_at: z.string(),
});
export type EmailSender = z.infer<typeof EmailSenderSchema>;

/** Names nobody should get as an address: they read as official or invite mail meant for someone else. */
export const RESERVED_ALIASES: readonly string[] = ['admin', 'administrator', 'info', 'support', 'postmaster', 'abuse', 'root', 'webmaster', 'hostmaster', 'noreply', 'no-reply', 'mail', 'office', 'kontakt', 'racun', 'racuni'];
const ALIAS_RE = /^[a-z0-9]([a-z0-9-]{1,30})[a-z0-9]$/;

/** The local part of the firm address (business 25.2). 3 to 32 characters, lower case, digits and single hyphens. */
export const EmailAliasSchema = z
  .string()
  .trim()
  .toLowerCase()
  .superRefine((v, ctx) => {
    if (!ALIAS_RE.test(v) || v.includes('--')) ctx.addIssue({ code: 'custom', message: 'email_intake.err_alias_format' });
    else if (RESERVED_ALIASES.includes(v)) ctx.addIssue({ code: 'custom', message: 'email_intake.err_alias_reserved' });
  });

export const EmailIntakeSchema = z.object({
  alias: z.string(),
  address: z.string(),
  state: z.enum(INTAKE_STATES),
  missing: z.array(z.enum(INTAKE_MISSING)),
  sync_state: z.enum(SYNC_STATES),
  auto_scan: z.boolean(),
  paused: z.boolean(),
  last_received_at: z.string().nullable(),
  senders: z.array(EmailSenderSchema),
  version: z.number().int(),
});
export type EmailIntake = z.infer<typeof EmailIntakeSchema>;

export const EmailIntakeUpdateSchema = z.object({
  auto_scan: z.boolean().optional(),
  paused: z.boolean().optional(),
});

/** A sender rule. Public mail domains are refused as `DOMAIN` rules (business R-25.3.2). */
export const EmailSenderInputSchema = z
  .object({
    kind: z.enum(SENDER_KINDS),
    value: z.string().trim().toLowerCase().min(1, msg('common.required')).max(254),
    sp_id: IdSchema.nullable().optional(),
  })
  .superRefine((v, ctx) => {
    const isEmail = z.email().safeParse(v.value).success;
    const isDomain = DOMAIN_RE.test(v.value);
    const bad = (key: MessageKey) => ctx.addIssue({ code: 'custom', path: ['value'], message: key });
    if (v.kind === 'EMAIL' && !isEmail) bad('email_intake.err_email');
    else if (v.kind === 'DOMAIN' && !isDomain) bad('email_intake.err_domain');
    else if (v.kind === 'DOMAIN' && PUBLIC_EMAIL_DOMAINS.includes(v.value)) bad('email_intake.err_public_domain');
    else if (v.kind === 'BLOCK' && !isEmail && !isDomain) bad('email_intake.err_block');
    if (v.kind === 'BLOCK' && v.sp_id) ctx.addIssue({ code: 'custom', path: ['sp_id'], message: 'email_intake.err_block' });
  });

const SenderParams = z.object({ id: IdSchema });

export const emailIntakeGet = defineOperation({
  name: 'email_intake.get', method: 'GET', path: '/firm/email-intake', scope: 'firm', permission: 'email_intake:read',
  output: EmailIntakeSchema, read: true, errors: ['FORBIDDEN'],
});
/** Pause, resume and the auto-scan switch: OWNER only (business 25.7). */
export const emailIntakeUpdate = defineOperation({
  name: 'email_intake.update', method: 'PATCH', path: '/firm/email-intake', scope: 'firm', permission: 'email_intake:manage',
  body: EmailIntakeUpdateSchema, output: EmailIntakeSchema, read: false, errors: ['VALIDATION_FAILED', 'READ_ONLY', 'FORBIDDEN'],
  events: ['email_intake.updated'],
});
export const EmailAliasInputSchema = z.object({ alias: EmailAliasSchema });
export const ALIAS_PROBLEMS = ['INVALID', 'RESERVED', 'TAKEN'] as const;
export type AliasProblem = (typeof ALIAS_PROBLEMS)[number];

/** A free-text alias to check while the owner types; the answer says why it cannot be used and offers free ones. */
export const EmailAliasCheckInputSchema = z.object({ alias: z.string().max(80) });
export const EmailAliasCheckSchema = z.object({
  /** Trimmed and lower-cased, as it would be saved. */
  alias: z.string(),
  address: z.string(),
  available: z.boolean(),
  /** True when it is the firm's own current alias (available, nothing to change). */
  current: z.boolean(),
  reason: z.enum(ALIAS_PROBLEMS).nullable(),
  /** Up to three free aliases close to the one typed, when it is reserved or taken. */
  suggestions: z.array(z.string()),
});
export type EmailAliasCheck = z.infer<typeof EmailAliasCheckSchema>;

/**
 * Is the alias free? Asks the provider too: VorxOS addresses share one domain with other VorxOS customers, so "free" means free
 * there, not only among this app's firms (business 25.2). A read: it changes nothing, and saving checks again.
 */
export const emailIntakeCheckAlias = defineOperation({
  name: 'email_intake.check_alias', method: 'POST', path: '/firm/email-intake/alias-check', scope: 'firm', permission: 'email_intake:manage',
  body: EmailAliasCheckInputSchema, output: EmailAliasCheckSchema, read: true, errors: ['VALIDATION_FAILED', 'FORBIDDEN'],
});

/**
 * The old address stops working immediately (business R-25.2.3). A taken alias is `VALIDATION_FAILED` on `alias`
 * (`email_intake.err_alias_taken`) with `params.suggestions`.
 */
export const emailIntakeSetAlias = defineOperation({
  name: 'email_intake.set_alias', method: 'PUT', path: '/firm/email-intake/alias', scope: 'firm', permission: 'email_intake:manage',
  body: EmailAliasInputSchema, output: EmailIntakeSchema, read: false, errors: ['VALIDATION_FAILED', 'READ_ONLY', 'FORBIDDEN'], events: ['email_intake.alias_changed'],
});
export const emailSendersAdd = defineOperation({
  name: 'email_senders.add', method: 'POST', path: '/firm/email-senders', scope: 'firm', permission: 'email_senders:manage',
  body: EmailSenderInputSchema, output: EmailIntakeSchema, read: false, errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'READ_ONLY', 'FORBIDDEN'],
  events: ['email_sender.added'],
});
export const emailSendersRemove = defineOperation({
  name: 'email_senders.remove', method: 'DELETE', path: '/firm/email-senders/:id', scope: 'firm', permission: 'email_senders:manage',
  params: SenderParams, output: EmailIntakeSchema, read: false, errors: ['NOT_FOUND', 'READ_ONLY', 'FORBIDDEN'], events: ['email_sender.removed'],
});
