import { z } from 'zod';

/**
 * The VorxOS webhook events about mail on a firm's inbox (tech spec 12.3, 12.6 V-4). VorxOS has not published the payload yet;
 * this is the shape the app asks for: the inbox address (which names the firm), the message and why it was held or refused.
 */
export const VorxosEmailEventSchema = z.object({
  /** Unique per delivery attempt group; the message id makes the handling idempotent. */
  id: z.string().min(1),
  type: z.enum(['EMAIL_HELD', 'EMAIL_IMPORTED', 'EMAIL_REJECTED', 'EMAIL_DISCARDED']),
  inbox_address: z.string().min(3),
  message: z.object({
    id: z.string().min(1),
    from: z.string().min(3).max(320),
    subject: z.string().max(1000).optional(),
    received_at: z.string(),
    reason: z.string().max(60).nullish(),
    attachments: z.array(z.object({ filename: z.string().max(255), size: z.number().int().nonnegative(), outcome: z.string().max(60).nullish() })).max(50).default([]),
  }),
});
export type VorxosEmailEvent = z.infer<typeof VorxosEmailEventSchema>;
