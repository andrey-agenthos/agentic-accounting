import { z } from 'zod';

/** Stable error codes; every code has an `errors.<CODE>` message key in the catalogs (tech spec 02 §2.4). */
export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'INVALID_CREDENTIALS',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONTEXT_REQUIRED',
  'ORIGIN_NOT_ALLOWED',
  'VALIDATION_FAILED',
  'VERSION_CONFLICT',
  'RATE_LIMITED',
  'INTERNAL',
  'CUSTOMER_DUPLICATE',
  'CUSTOMER_HAS_INVOICES',
  'INVOICE_NUMBER_TAKEN',
  'SP_JIB_DUPLICATE',
  'SP_INCOMPLETE',
  'INVALID_STATE',
  'LAST_OWNER',
  'ALREADY_MEMBER',
  'SP_USER_EXISTS',
  'INVITATION_INVALID',
  'INVITATION_EMAIL_MISMATCH',
  'UPLOAD_INVALID',
  'STATEMENT_NOT_BOOKABLE',
  'FORM_DATA_MISSING',
  'READ_ONLY',
  'BANK_ACCOUNT_DUPLICATE',
  'BANK_ACCOUNT_IN_USE',
  'PAYMENT_FAILED',
  'EXPORT_NOT_READY',
  'CONFIG_MISSING',
  'TRIAL_SP_LIMIT',
  'INSUFFICIENT_CREDITS',
  'DOCUMENT_DUPLICATE',
  'CAPTCHA_REQUIRED',
  'CAPTCHA_FAILED',
  'EMAIL_QUOTA_EXCEEDED',
  'EMAIL_FAILED',
  'EMAIL_NOT_VERIFIED',
  'CODE_INVALID',
  'CODE_EXPIRED',
  'CODE_ATTEMPTS_EXCEEDED',
  'ACCESS_LINK_INVALID',
  'REGISTRATION_CLOSED',
  'OAUTH_REQUEST_INVALID',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message_key: z.string(),
    params: z.record(z.string(), z.unknown()).optional(),
    /** Field path (`a.b.0.c`) to message key; the form layer maps these back to RHF fields. */
    field_errors: z.record(z.string(), z.string()).optional(),
    request_id: z.string(),
  }),
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

export const STATUS_OF: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONTEXT_REQUIRED: 409,
  ORIGIN_NOT_ALLOWED: 403,
  VALIDATION_FAILED: 400,
  VERSION_CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  CUSTOMER_DUPLICATE: 409,
  CUSTOMER_HAS_INVOICES: 409,
  INVOICE_NUMBER_TAKEN: 409,
  SP_JIB_DUPLICATE: 409,
  SP_INCOMPLETE: 409,
  INVALID_STATE: 409,
  LAST_OWNER: 409,
  ALREADY_MEMBER: 409,
  SP_USER_EXISTS: 409,
  INVITATION_INVALID: 410,
  INVITATION_EMAIL_MISMATCH: 403,
  UPLOAD_INVALID: 422,
  STATEMENT_NOT_BOOKABLE: 409,
  FORM_DATA_MISSING: 409,
  READ_ONLY: 403,
  BANK_ACCOUNT_DUPLICATE: 409,
  BANK_ACCOUNT_IN_USE: 409,
  PAYMENT_FAILED: 402,
  EXPORT_NOT_READY: 409,
  CONFIG_MISSING: 409,
  TRIAL_SP_LIMIT: 409,
  INSUFFICIENT_CREDITS: 402,
  DOCUMENT_DUPLICATE: 409,
  CAPTCHA_REQUIRED: 422,
  CAPTCHA_FAILED: 422,
  EMAIL_QUOTA_EXCEEDED: 429,
  EMAIL_FAILED: 502,
  EMAIL_NOT_VERIFIED: 403,
  CODE_INVALID: 400,
  CODE_EXPIRED: 410,
  CODE_ATTEMPTS_EXCEEDED: 429,
  ACCESS_LINK_INVALID: 404,
  REGISTRATION_CLOSED: 403,
  OAUTH_REQUEST_INVALID: 400,
};

/** Thrown by services and operation handlers; the error mapper turns it into the envelope. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly params?: Record<string, unknown>,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(code);
  }
  get status(): number {
    return STATUS_OF[this.code];
  }
}
