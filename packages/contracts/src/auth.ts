import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema } from './common';
import { defineOperation } from './operation';
import { ROLES } from './permissions';

const msg = (k: MessageKey) => ({ message: k });

/** The current terms and privacy notice; stored on the user at sign-up (business 05 §5.1.1). Bump it when the text changes. */
export const TERMS_VERSION = '2026-12-09';
export const OTP_LENGTH = 6;
export const OTP_TTL_MINUTES = 10;

/** `email` takes the address or the username (business 05 §5.1.1). */
export const SignInSchema = z.object({ email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256),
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

/** Lower-case letters, digits, `.` and `_`; 3 to 30 characters (business 05 §5.1.1). */
export const UsernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9._]{3,30}$/, msg('signup.err_username'));
export const SignUpPasswordSchema = z.string().min(10, msg('signup.err_password')).max(256, msg('signup.err_password'));
const NameSchema = z.string().trim().min(1, msg('common.required')).max(100);
const EmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email(msg('customer_form.err_email')));
export const OtpCodeSchema = z.string().trim().regex(/^\d{6}$/, msg('verify.err_code_format'));

export const SignUpSchema = z.object({
  first_name: NameSchema,
  last_name: NameSchema,
  email: EmailSchema,
  username: UsernameSchema,
  password: SignUpPasswordSchema,
  accept_terms: z.literal(true, msg('signup.err_terms')),
  captcha_token: z.string().min(1).max(4096).optional(),
  /** The personal sign-up link of an approved access request (tech spec 15 §15.5.3); required while registration is by request. */
  access_token: z.string().min(1).max(200).optional(),
});
export type SignUpInput = z.infer<typeof SignUpSchema>;

export const VerifyEmailSchema = z.object({ email: EmailSchema, code: OtpCodeSchema });
export const ResendCodeSchema = z.object({ email: EmailSchema, captcha_token: z.string().min(1).max(4096).optional() });
/** The person mistyped the address on the code screen: the password proves the account is theirs. */
export const ChangeEmailSchema = z.object({ email: EmailSchema, password: z.string().min(1).max(256), new_email: EmailSchema });
export const CodeSentSchema = z.object({ email: z.string(), resend_in_seconds: z.number().int().min(0), expires_in_minutes: z.number().int() });

/** An invitation waiting for this address (business 05 §5.1.3): the link in the email is what accepts it. */
export const PendingInvitationSchema = z.object({ kind: z.enum(['MEMBER', 'SP_USER']), firm_name: z.string() });

export const MeSchema = z.object({
  user: z.object({ id: IdSchema, email: z.string(), name: z.string() }),
  contexts: z.array(ContextSchema),
  active: ContextSchema.nullable(),
  /** A user without any firm: the web app sends them to the firm wizard (or tells them about the invitation). */
  pending_invitations: z.array(PendingInvitationSchema),
  /** The OWNER has not finished the firm wizard yet: it resumes where it was left. */
  onboarding_pending: z.boolean(),
  /** Wizard step 1 defaults from the access request, only while the user has no context at all (tech spec 15 §15.5.4). */
  firm_prefill: z.object({ name: z.string(), phone: z.string(), city: z.string().nullable() }).nullable(),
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

export const authSignUp = defineOperation({
  name: 'auth.sign_up', method: 'POST', path: '/auth/sign-up', scope: 'public',
  body: SignUpSchema, output: CodeSentSchema, read: false,
  errors: ['VALIDATION_FAILED', 'RATE_LIMITED', 'CAPTCHA_REQUIRED', 'CAPTCHA_FAILED', 'EMAIL_FAILED', 'REGISTRATION_CLOSED', 'ACCESS_LINK_INVALID'], events: ['auth.signed_up'],
});
export const authVerifyEmail = defineOperation({
  name: 'auth.verify_email', method: 'POST', path: '/auth/verify-email', scope: 'public',
  body: VerifyEmailSchema, output: z.object({ ok: z.literal(true) }), read: false,
  errors: ['CODE_INVALID', 'CODE_EXPIRED', 'CODE_ATTEMPTS_EXCEEDED', 'RATE_LIMITED'], events: ['auth.email_verified'],
});
export const authResendCode = defineOperation({
  name: 'auth.resend_code', method: 'POST', path: '/auth/resend-code', scope: 'public',
  body: ResendCodeSchema, output: CodeSentSchema, read: false,
  errors: ['RATE_LIMITED', 'CAPTCHA_REQUIRED', 'CAPTCHA_FAILED', 'EMAIL_FAILED'],
});
export const authChangeEmail = defineOperation({
  name: 'auth.change_email', method: 'POST', path: '/auth/change-email', scope: 'public',
  body: ChangeEmailSchema, output: CodeSentSchema, read: false,
  errors: ['INVALID_CREDENTIALS', 'VALIDATION_FAILED', 'INVALID_STATE', 'RATE_LIMITED', 'EMAIL_FAILED'], events: ['auth.email_changed'],
});
export const authUsernameAvailable = defineOperation({
  name: 'auth.username_available', method: 'GET', path: '/auth/username-available/:username', scope: 'public',
  params: z.object({ username: z.string().min(1).max(60) }), output: z.object({ available: z.boolean() }), read: true, errors: ['RATE_LIMITED'],
});

// ── Firm creation: wizard step 1 (business 05 §5.1.3) ───────────────────────────────────────────
const optionalText = (max: number) => z.string().trim().max(max).optional();
export const FirmCreateSchema = z.object({
  name: z.string().trim().min(1, msg('sp_form.err_name')).max(200),
  // No JIB here: the owner rarely has it at hand when signing up; it is added later in the firm settings.
  address: optionalText(200),
  city: optionalText(100),
  municipality: z.string().trim().min(1, msg('common.required')).max(100),
  phone: z.string().trim().min(1, msg('common.required')).max(40),
  /** The reply-to of obligation emails; prefilled with the account email. */
  email: z.string().trim().toLowerCase().pipe(z.email(msg('customer_form.err_email'))),
  marketing_consent: z.boolean().optional(),
});
export type FirmCreateInput = z.infer<typeof FirmCreateSchema>;

/** Creates the firm, the OWNER membership and starts the trial; only for a user who has no firm yet. */
export const firmCreate = defineOperation({
  name: 'firm.create', method: 'POST', path: '/firm-create', scope: 'user',
  body: FirmCreateSchema, output: z.object({ firm_id: IdSchema }), read: false,
  errors: ['VALIDATION_FAILED', 'INVALID_STATE', 'UNAUTHENTICATED'], events: ['firm.created'],
});
export const firmFinishOnboarding = defineOperation({
  name: 'firm.finish_onboarding', method: 'POST', path: '/firm/onboarding/finish', scope: 'firm', permission: 'firm_settings:write',
  output: z.object({ ok: z.literal(true) }), read: false, errors: ['FORBIDDEN'], events: ['firm.onboarding_finished'],
});
