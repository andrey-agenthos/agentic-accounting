import { z } from 'zod';
import { IdSchema } from './common';
import { defineOperation } from './operation';
import { ROLES } from './permissions';

export const SignInSchema = z.object({ email: z.email(), password: z.string().min(1).max(256),
  /** Cloudflare Turnstile token; required after repeated failures when captcha is on (tech spec 04 §4.4). */
  captcha_token: z.string().min(1).max(4096).optional(),
});

/** One place a user can work: a firm as OWNER/ACCOUNTANT, or one SP as its user (tech spec 04 §4.1). */
export const ContextSchema = z.object({
  firm_id: IdSchema,
  firm_name: z.string(),
  role: z.enum(ROLES),
  sp_id: IdSchema.nullable(),
});
export type Context = z.infer<typeof ContextSchema>;

export const MeSchema = z.object({
  user: z.object({ id: IdSchema, email: z.string(), name: z.string() }),
  contexts: z.array(ContextSchema),
  active: ContextSchema.nullable(),
});
export type Me = z.infer<typeof MeSchema>;

export const authSignIn = defineOperation({
  name: 'auth.sign_in', method: 'POST', path: '/auth/sign-in', scope: 'public',
  body: SignInSchema, output: z.object({ ok: z.literal(true) }), read: false, errors: ['INVALID_CREDENTIALS', 'RATE_LIMITED', 'CAPTCHA_REQUIRED', 'CAPTCHA_FAILED'],
});
export const authSignOut = defineOperation({
  name: 'auth.sign_out', method: 'POST', path: '/auth/sign-out', scope: 'user',
  output: z.object({ ok: z.literal(true) }), read: false, errors: ['UNAUTHENTICATED'],
});
export const authMe = defineOperation({
  name: 'auth.me', method: 'GET', path: '/me', scope: 'user',
  output: MeSchema, read: true, errors: ['UNAUTHENTICATED'],
});
