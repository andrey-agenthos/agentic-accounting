import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema } from './common';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });

/** How many SPs the requester keeps books for (business 27.4). */
export const SP_COUNT_BANDS = ['1-10', '11-30', '31-60', '61-100', '100+'] as const;
export type SpCountBand = (typeof SP_COUNT_BANDS)[number];
/** How the requester wants to be reached; the form's default is `PHONE`. */
export const CONTACT_CHANNELS = ['PHONE', 'VIBER', 'WHATSAPP', 'EMAIL'] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];
export const ACCESS_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'DECLINED', 'REGISTERED'] as const;
export type AccessRequestStatus = (typeof ACCESS_REQUEST_STATUSES)[number];
export const ACCESS_DECISIONS = ['APPROVE', 'DECLINE', 'NEW_LINK'] as const;
export type AccessDecision = (typeof ACCESS_DECISIONS)[number];
export const REGISTRATION_MODES = ['request', 'open'] as const;
export type RegistrationMode = (typeof REGISTRATION_MODES)[number];

const NameSchema = z
  .string()
  .trim()
  .min(1, msg('common.required'))
  .max(100, msg('access_request.err_too_long'));
const optionalText = (max: number) =>
  z.string().trim().max(max, msg('access_request.err_too_long')).optional();
/** One-time link tokens travel in a POST body, never in a path or a query (tech spec 15 §15.4). */
const TokenSchema = z.string().min(1).max(200);

/** The public request form (business 27.4). `website` is the trap field: people leave it empty. */
export const AccessRequestSchema = z.object({
  first_name: NameSchema,
  last_name: NameSchema,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email(msg('customer_form.err_email'))),
  phone: z
    .string()
    .trim()
    .min(6, msg('access_request.err_phone'))
    .max(40, msg('access_request.err_phone'))
    .regex(/^[0-9 +/()-]+$/, msg('access_request.err_phone')),
  firm_name: z
    .string()
    .trim()
    .min(1, msg('common.required'))
    .max(200, msg('access_request.err_too_long')),
  city: optionalText(100),
  sp_count_band: z.enum(SP_COUNT_BANDS, msg('common.required')),
  current_tool: optionalText(200),
  contact_channel: z.enum(CONTACT_CHANNELS, msg('common.required')),
  message: optionalText(1000),
  locale: z.enum(['ba', 'en', 'sr']),
  consent: z.literal(true, msg('access_request.err_consent')),
  captcha_token: z.string().min(1).max(4096).optional(),
  website: z.string().max(200).optional(),
});
export type AccessRequestInput = z.infer<typeof AccessRequestSchema>;

/** What the operator's review page shows. Never a token or a hash. */
export const AccessReviewSchema = z.object({
  id: IdSchema,
  status: z.enum(ACCESS_REQUEST_STATUSES),
  created_at: z.string(),
  first_name: z.string(),
  last_name: z.string(),
  email: z.string(),
  phone: z.string(),
  firm_name: z.string(),
  city: z.string().nullable(),
  sp_count_band: z.enum(SP_COUNT_BANDS),
  current_tool: z.string().nullable(),
  contact_channel: z.enum(CONTACT_CHANNELS),
  message: z.string().nullable(),
  operator_note: z.string().nullable(),
  decided_at: z.string().nullable(),
  registered_at: z.string().nullable(),
  previous_declined_at: z.string().nullable(),
  signup_expires_at: z.string().nullable(),
});
export type AccessReview = z.infer<typeof AccessReviewSchema>;

export const AccessTokenSchema = z.object({ token: TokenSchema });
export const AccessDecideSchema = z.object({
  token: TokenSchema,
  action: z.enum(ACCESS_DECISIONS),
  note: z.string().trim().max(1000, msg('access_request.err_too_long')).optional(),
});
export type AccessDecideInput = z.infer<typeof AccessDecideSchema>;
export const AccessDecisionSchema = AccessReviewSchema.extend({
  signup_link: z.string().nullable(),
});
export type AccessDecisionResult = z.infer<typeof AccessDecisionSchema>;
export const AccessSignupPreviewSchema = z.object({
  first_name: z.string(),
  last_name: z.string(),
  email: z.string(),
  expires_at: z.string(),
});
export type AccessSignupPreview = z.infer<typeof AccessSignupPreviewSchema>;
export const PublicConfigSchema = z.object({ registration_mode: z.enum(REGISTRATION_MODES) });
export type PublicConfig = z.infer<typeof PublicConfigSchema>;

export const platformPublicConfig = defineOperation({
  name: 'platform.public_config',
  method: 'GET',
  path: '/public-config',
  scope: 'public',
  output: PublicConfigSchema,
  read: true,
  errors: [],
});
export const accessRequestsSubmit = defineOperation({
  name: 'access_requests.submit',
  method: 'POST',
  path: '/access-requests',
  scope: 'public',
  body: AccessRequestSchema,
  output: z.object({ ok: z.literal(true) }),
  read: false,
  errors: ['VALIDATION_FAILED', 'RATE_LIMITED', 'CAPTCHA_REQUIRED', 'CAPTCHA_FAILED'],
  events: ['access.requested', 'access.updated'],
});
export const accessRequestsReviewPreview = defineOperation({
  name: 'access_requests.review_preview',
  method: 'POST',
  path: '/access-requests/review/preview',
  scope: 'public',
  body: AccessTokenSchema,
  output: AccessReviewSchema,
  read: true,
  errors: ['ACCESS_LINK_INVALID', 'RATE_LIMITED'],
});
export const accessRequestsDecide = defineOperation({
  name: 'access_requests.decide',
  method: 'POST',
  path: '/access-requests/review/decide',
  scope: 'public',
  body: AccessDecideSchema,
  output: AccessDecisionSchema,
  read: false,
  errors: ['ACCESS_LINK_INVALID', 'INVALID_STATE', 'RATE_LIMITED'],
  events: ['access.approved', 'access.link_reissued', 'access.declined'],
});
export const accessRequestsSignupPreview = defineOperation({
  name: 'access_requests.signup_preview',
  method: 'POST',
  path: '/access-requests/signup/preview',
  scope: 'public',
  body: AccessTokenSchema,
  output: AccessSignupPreviewSchema,
  read: true,
  errors: ['ACCESS_LINK_INVALID', 'RATE_LIMITED'],
});
