import { z } from 'zod';
import { IdSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';
import { SENDER_KINDS } from './email-intake';
import { FAILURE_REASONS } from './statements';

/** Mail that arrived on the firm address, and the held ones a person decides on (business 25.4, tech 12.4). */

export const EMAIL_MESSAGE_STATUSES = ['HELD', 'IMPORTED', 'REJECTED', 'DECLINED', 'EXPIRED'] as const;
export type EmailMessageStatus = (typeof EMAIL_MESSAGE_STATUSES)[number];
/** Why mail was held, declined or rejected. The screen turns a code into text in the user's language (`email_messages.reason.<CODE>`). */
export const EMAIL_MESSAGE_REASONS = ['UNVERIFIED_SENDER', 'NOT_PROVEN', 'NO_CREDITS', 'TOO_MANY_WAITING', 'BLOCKED', 'VIRUS', 'SPAM', 'NO_READABLE_FILES', 'TOO_MANY_FILES', 'RATE_LIMITED', 'INBOX_PAUSED', 'PROVIDER_ERROR', 'UNSUPPORTED', 'EXPIRED', 'OTHER'] as const;
export type EmailMessageReason = (typeof EMAIL_MESSAGE_REASONS)[number];

export const EMAIL_IMPORT_STATES = ['PROCESSING', 'IMPORTED', 'UNASSIGNED', 'NO_STATEMENT', 'FAILED'] as const;
export type EmailImportState = (typeof EMAIL_IMPORT_STATES)[number];
/** Why the files of an imported email could not be read (`import_note.reason`); shown as `email_messages.import_failure.<CODE>`. */
export const EMAIL_IMPORT_FAILURES = [...FAILURE_REASONS, 'TIMEOUT'] as const;

export const EmailAttachmentSchema = z.object({ filename: z.string(), size: z.number().int().nonnegative(), outcome: z.string().nullable() });

export const EmailMessageRowSchema = z.object({
  id: IdSchema,
  from_address: z.string(),
  from_domain: z.string(),
  subject: z.string(),
  received_at: z.string(),
  status: z.enum(EMAIL_MESSAGE_STATUSES),
  reason: z.string().nullable(),
  attachments: z.array(EmailAttachmentSchema),
  file_names: z.string(),
  decided_at: z.string().nullable(),
  /** When the files are deleted: a held message then expires; a declined one can be approved until then. Null once they are gone. */
  expires_at: z.string().nullable(),
  /** The sender's domain is a public mail service: a `DOMAIN` rule would be refused (business R-25.3.2). */
  domain_is_public: z.boolean(),
  /** What became of the imported files here (tech 12.3); null while nothing was imported. */
  import_state: z.enum(EMAIL_IMPORT_STATES).nullable(),
  /** Statements made, SPs they went to, account numbers no SP has, documents that are not statements, failure reason. */
  import_note: z.object({
    statements: z.number().int().optional(),
    sp_names: z.array(z.string()).optional(),
    unmatched_accounts: z.array(z.string()).optional(),
    other_documents: z.number().int().optional(),
    failed_documents: z.number().int().optional(),
    reason: z.string().optional(),
  }).nullable(),
  version: z.number().int(),
});
export type EmailMessageRow = z.infer<typeof EmailMessageRowSchema>;

export const EMAIL_MESSAGE_LIST_FIELDS = {
  received_at: { type: 'date', sortable: true, filterable: true },
  from_address: { type: 'text', sortable: true, filterable: true },
  subject: { type: 'text', sortable: true, filterable: true },
  status: { type: 'enum', sortable: true, filterable: true },
  reason: { type: 'enum', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

export const EmailMessagesWaitingSchema = z.object({ held: z.number().int() });
const MessageParams = z.object({ id: IdSchema });

/** The rule "Odobri i dodaj pošiljaoca" adds: the whole address, or its domain when that is not a public mail service. */
export const ApproveAndAddSchema = z.object({
  kind: z.enum(SENDER_KINDS).exclude(['BLOCK']),
  sp_id: IdSchema.nullable().optional(),
});

const errors = ['NOT_FOUND', 'INVALID_STATE', 'VALIDATION_FAILED', 'EMAIL_FAILED', 'READ_ONLY', 'FORBIDDEN'] as const;

export const emailMessagesList = defineOperation({
  name: 'email_messages.list', method: 'POST', path: '/firm/email-messages/query', scope: 'firm', permission: 'email_messages:read',
  body: ListInputSchema, output: listOutputSchema(EmailMessageRowSchema), read: true, errors: ['FORBIDDEN'],
});
/** Feeds the badge on the menu item and the notice on the monthly overview. */
export const emailMessagesWaiting = defineOperation({
  name: 'email_messages.waiting', method: 'GET', path: '/firm/email-messages/waiting', scope: 'firm', permission: 'email_messages:read',
  output: EmailMessagesWaitingSchema, read: true, errors: ['FORBIDDEN'],
});
export const emailMessagesApproveOnce = defineOperation({
  name: 'email_messages.approve_once', method: 'POST', path: '/firm/email-messages/:id/approve-once', scope: 'firm', permission: 'email_messages:decide',
  params: MessageParams, output: EmailMessageRowSchema, read: false, errors, events: ['email_message.approved'],
});
export const emailMessagesApproveAndAdd = defineOperation({
  name: 'email_messages.approve_and_add', method: 'POST', path: '/firm/email-messages/:id/approve-and-add', scope: 'firm', permission: 'email_messages:decide',
  params: MessageParams, body: ApproveAndAddSchema, output: EmailMessageRowSchema, read: false, errors, events: ['email_message.approved', 'email_sender.added'],
});
export const emailMessagesDecline = defineOperation({
  name: 'email_messages.decline', method: 'POST', path: '/firm/email-messages/:id/decline', scope: 'firm', permission: 'email_messages:decide',
  params: MessageParams, output: EmailMessageRowSchema, read: false, errors, events: ['email_message.declined'],
});
export const emailMessagesDeclineAndBlock = defineOperation({
  name: 'email_messages.decline_and_block', method: 'POST', path: '/firm/email-messages/:id/decline-and-block', scope: 'firm', permission: 'email_messages:decide',
  params: MessageParams, output: EmailMessageRowSchema, read: false, errors, events: ['email_message.declined', 'email_sender.added'],
});
