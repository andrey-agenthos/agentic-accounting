import { EMAIL_MESSAGE_REASONS, type EmailMessageReason } from '@sp/contracts';
import { z } from 'zod';

const Attachment = z.object({ filename: z.string().max(255), size: z.number().int().nonnegative(), outcome: z.string().max(60).nullish() });
const TYPES = ['EMAIL_HELD', 'EMAIL_IMPORTED', 'EMAIL_REJECTED', 'EMAIL_DISCARDED'] as const;

/**
 * VorxOS's webhook envelope for mail on an inbox (R25 V-4, `libs/nest/src/webhook-events.service.ts` `emailEvent`):
 * `{ id, type, data: { email_message: { id, inbox_id, group_id, from, subject, received_at, status, attachments }, client_group, reason?, job_id? } }`.
 */
const VorxosEnvelopeSchema = z.object({
  id: z.string().min(1),
  type: z.enum(TYPES),
  data: z.object({
    email_message: z.object({
      id: z.string().min(1),
      inbox_id: z.string().min(1),
      from: z.string().max(320).nullish(),
      subject: z.string().max(1000).nullish(),
      received_at: z.string(),
      attachments: z.array(Attachment).max(50).default([]),
    }),
    reason: z.string().max(60).nullish(),
    job_id: z.string().nullish(),
  }),
});

/** The shape the app asked for before VorxOS published its own (tech 12.5); still read so recorded fixtures keep working. */
const LegacySchema = z.object({
  id: z.string().min(1),
  type: z.enum(TYPES),
  inbox_address: z.string().min(3),
  message: z.object({
    id: z.string().min(1),
    from: z.string().min(3).max(320),
    subject: z.string().max(1000).optional(),
    received_at: z.string(),
    reason: z.string().max(60).nullish(),
    attachments: z.array(Attachment).max(50).default([]),
  }),
  job_id: z.string().nullish(),
});

/** One event, whichever shape it came in: the inbox is named by VorxOS id or by address. */
export type VorxosEmailEvent = {
  id: string;
  type: (typeof TYPES)[number];
  inbox: { id: string } | { address: string };
  message: { id: string; from: string; subject: string; received_at: string; reason: string | null; attachments: { filename: string; size: number; outcome: string | null }[] };
  /** The job the files became (`EMAIL_IMPORTED`). */
  jobId: string | null;
};

export function parseVorxosEmailEvent(json: unknown): VorxosEmailEvent | null {
  const real = VorxosEnvelopeSchema.safeParse(json);
  if (real.success) {
    const { data } = real.data;
    const m = data.email_message;
    return {
      id: real.data.id, type: real.data.type, inbox: { id: m.inbox_id },
      message: { id: m.id, from: m.from ?? '', subject: m.subject ?? '', received_at: m.received_at, reason: data.reason ?? null, attachments: m.attachments.map((a) => ({ ...a, outcome: a.outcome ?? null })) },
      jobId: data.job_id ?? null,
    };
  }
  const old = LegacySchema.safeParse(json);
  if (!old.success) return null;
  const m = old.data.message;
  return {
    id: old.data.id, type: old.data.type, inbox: { address: old.data.inbox_address },
    message: { id: m.id, from: m.from, subject: m.subject ?? '', received_at: m.received_at, reason: m.reason ?? null, attachments: m.attachments.map((a) => ({ ...a, outcome: a.outcome ?? null })) },
    jobId: old.data.job_id ?? null,
  };
}

/** True for the `EMAIL_*` event types, so the job webhook can hand them over when VorxOS posts every event to one URL. */
export const isVorxosEmailEventType = (type: unknown): boolean => typeof type === 'string' && (TYPES as readonly string[]).includes(type);

/** VorxOS's names (`libs/shared/src/email-intake.ts`) for reasons the app calls something else; the rest are the same. */
const REASON_OF_VORXOS: Record<string, EmailMessageReason> = { SENDER_NOT_APPROVED: 'UNVERIFIED_SENDER', SENDER_NOT_PROVEN: 'NOT_PROVEN', IMPORT_FAILED: 'PROVIDER_ERROR' };

/** Why VorxOS held or refused a message, as our code. `OTHER` is a reason this version does not know. */
export function reasonOf(code: string | null): EmailMessageReason | null {
  if (!code) return null;
  return REASON_OF_VORXOS[code] ?? ((EMAIL_MESSAGE_REASONS as readonly string[]).includes(code) ? (code as EmailMessageReason) : 'OTHER');
}
