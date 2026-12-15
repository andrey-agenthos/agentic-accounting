import { z } from 'zod';

/** Validated at boot; the process refuses to start on a missing or malformed value (tech spec 01 §1.5). */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** `app_user`: no BYPASSRLS. */
  DATABASE_URL: z.string().min(1),
  /** `app_system`: BYPASSRLS, only for audited cross-firm jobs; the API itself does not need it. */
  DATABASE_SYSTEM_URL: z.string().optional(),
  AUTH_SECRET: z.string().min(32),
  /** Public base URL of the API, as the browser sees it (cookie scope and Better Auth's origin checks). */
  API_BASE_URL: z.string().url(),
  /** Origins allowed to send mutating requests with the session cookie (CSRF defence), comma separated. */
  /** `log`: mail is written to the log (development). `resend`: sent through Resend; needs RESEND_API_KEY and RESEND_WEBHOOK_SECRET. */
  EMAIL_DRIVER: z.enum(['log', 'resend']).default('log'),
  RESEND_API_KEY: z.string().min(1).optional(),
  /** Signing secret of the Resend webhook (`whsec_…`, Svix): bounces and complaints reach POST /api/webhooks/resend. */
  RESEND_WEBHOOK_SECRET: z.string().min(1).optional(),
  /** Override of the Resend API origin (a local fake in tests and staging checks). */
  RESEND_API_URL: z.string().url().optional(),
  /** Sender of platform mail, on the domain verified in Resend. */
  EMAIL_FROM: z.string().default('Tabula <no-reply@example.com>'),
  /** Domain of the firms' import addresses (business 25.2). VorxOS owns the real inbound domain. */
  EMAIL_INBOUND_DOMAIN: z.string().default('in.example.test'),
  /** `request` (default): sign-up needs a personal link from an approved access request. `open`: anyone may sign up (business 27.3). */
  REGISTRATION_MODE: z.enum(['request', 'open']).default('request'),
  /** Who is alerted about access requests, comma separated. Unset or empty is valid: requests are then only logged (business 27.5). */
  OPERATOR_EMAILS: z.string().optional().transform((v) => (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)),
  /** Validity of the operator's review link (business `access.review_link_days`). */
  ACCESS_REVIEW_LINK_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  /** Declined and unused approved requests are deleted this long after their last change (business `access.retention_months`). */
  ACCESS_RETENTION_MONTHS: z.coerce.number().int().min(1).max(120).default(12),
  /** Invitation validity (business `auth.invite_days`). */
  INVITE_DAYS: z.coerce.number().int().min(1).max(60).default(14),
  /** Statements slice (tech spec 05 §5.8): `memory` for tests, `local` writes under STORAGE_DIR, `r2` uses Cloudflare R2 (EU) and needs the R2_* variables. */
  STORAGE_DRIVER: z.enum(['memory', 'local', 'r2']).default('local'),
  STORAGE_DIR: z.string().default('.data/storage'),
  R2_ACCOUNT_ID: z.string().min(1).optional(),
  R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  R2_BUCKET: z.string().min(1).optional(),
  /** Overrides the default `https://<account>.eu.r2.cloudflarestorage.com`. */
  R2_ENDPOINT: z.string().url().optional(),
  /** Matching AI (business 12.4.6). `off`: deterministic pipeline only. `anthropic` needs ANTHROPIC_API_KEY. Tests bind a fake regardless. */
  AI_DRIVER: z.enum(['off', 'anthropic']).default('off'),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  /** Model id for line classification; unset uses the adapter default (a small, cheap model). */
  ANTHROPIC_MODEL: z.string().min(1).optional(),
  /** Platform-paid AI is capped per firm over a rolling 24 hours: number of calls and USD spend. */
  AI_MAX_CALLS_PER_FIRM_DAY: z.coerce.number().int().min(1).default(200),
  AI_MAX_COST_USD_PER_FIRM_DAY: z.coerce.number().min(0.01).default(2),
  /** Document parser and OCR (tech spec 05 §5.4): `fake` needs no network; `vorxos` needs the three VORXOS_* values. */
  PARSER_DRIVER: z.enum(['fake', 'vorxos']).default('fake'),
  VORXOS_BASE_URL: z.string().url().optional(),
  VORXOS_API_KEY: z.string().min(1).optional(),
  /** Verifies `POST /api/webhooks/vorxos` (HMAC-SHA256). */
  VORXOS_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** Drains the statement queue inside the API process (the worker app takes this over, tech spec 05 §5.1). */
  STATEMENT_WORKER: z.enum(['on', 'off']).default('on'),
  /** `stmt.provider_jobs_per_min` (business 11.2): provider job creations per minute, platform-wide. */
  STMT_PROVIDER_JOBS_PER_MIN: z.coerce.number().int().min(1).max(600).default(10),
  /** Authenticates the billing webhook of the stub provider (the Stripe adapter verifies its own signature). Unset: webhooks are refused. */
  BILLING_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** `stub`: development and tests, no money moves. `stripe`: Checkout, Billing Portal and the signed webhook at `/api/webhooks/stripe`. */
  BILLING_DRIVER: z.enum(['stub', 'stripe']).default('stub'),
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  /** Signing secret of the webhook endpoint (`whsec_...`). */
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  /** Recurring, licensed, per-unit monthly price in BAM; the quantity is the number of billable active SPs. */
  STRIPE_PRICE_ID: z.string().min(1).optional(),
  /** Optional yearly price (prepay with discount, business 19.4). Without it the yearly interval is refused for cards. */
  STRIPE_PRICE_ID_YEARLY: z.string().min(1).optional(),
  /** In-process maintenance (retention purges, export expiry, billing rollover); a scheduled worker takes this over. */
  MAINTENANCE: z.enum(['on', 'off']).default('on'),
  /** Rate limiting (tech spec 02 §2.10). Default: on, except under NODE_ENV=test. In-process windows until Redis exists. */
  RATE_LIMIT: z.enum(['on', 'off']).optional(),
  RATE_LIMIT_GENERAL_PER_MIN: z.coerce.number().int().min(1).default(600),
  /** Sign-in requests per IP per minute; per account the limit is 10 attempts per 15 minutes. */
  RATE_LIMIT_AUTH_PER_MIN: z.coerce.number().int().min(1).default(20),
  /** MCP requests per user per minute (tech spec 04 §4.6); applies whatever RATE_LIMIT says. */
  MCP_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(120),
  /** `off`: no captcha. `stub`: tests and local (token `pass` succeeds). `turnstile`: Cloudflare, needs TURNSTILE_SECRET_KEY. */
  CAPTCHA_DRIVER: z.enum(['off', 'stub', 'turnstile']).default('off'),
  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
  /** Failed sign-ins per account or IP before a captcha is demanded (tech spec 04 §4.4). */
  CAPTCHA_AFTER_FAILURES: z.coerce.number().int().min(1).default(3),
  /** Error reporting. Without a DSN the reporter is a no-op. */
  SENTRY_DSN: z.string().url().optional(),
  APP_RELEASE: z.string().optional(),
  /** Redis (BullMQ jobs, SSE pub/sub, shared rate limits). Absent: in-process drivers (development, tests). */
  REDIS_URL: z.string().min(1).optional(),
  /** Key prefix of the BullMQ queues, so environments that share a Redis never meet. */
  QUEUE_PREFIX: z.string().min(1).default('sp'),
  /** `api` serves HTTP only and leaves background work to the `worker` process (needs REDIS_URL); `worker` runs jobs only; `all` does both. */
  PROCESS_ROLE: z.enum(['api', 'worker', 'all']).default('all'),
  WEB_ORIGINS: z.string().min(1).transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
}).refine((e) => e.STORAGE_DRIVER !== 'r2' || (!!e.R2_ACCOUNT_ID && !!e.R2_ACCESS_KEY_ID && !!e.R2_SECRET_ACCESS_KEY && !!e.R2_BUCKET), { message: 'R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET are required when STORAGE_DRIVER=r2', path: ['STORAGE_DRIVER'] })
  .refine((e) => e.AI_DRIVER !== 'anthropic' || !!e.ANTHROPIC_API_KEY, { message: 'ANTHROPIC_API_KEY is required when AI_DRIVER=anthropic', path: ['ANTHROPIC_API_KEY'] })
  .refine((e) => e.PARSER_DRIVER !== 'vorxos' || (!!e.VORXOS_BASE_URL && !!e.VORXOS_API_KEY && !!e.VORXOS_WEBHOOK_SECRET), { message: 'VORXOS_BASE_URL, VORXOS_API_KEY and VORXOS_WEBHOOK_SECRET are required when PARSER_DRIVER=vorxos', path: ['PARSER_DRIVER'] })
  .refine((e) => e.PROCESS_ROLE !== 'worker' || !!e.REDIS_URL, { message: 'REDIS_URL is required when PROCESS_ROLE=worker', path: ['REDIS_URL'] })
  .refine((e) => e.EMAIL_DRIVER !== 'resend' || !!e.RESEND_API_KEY, { message: 'RESEND_API_KEY is required when EMAIL_DRIVER=resend', path: ['RESEND_API_KEY'] })
  .refine((e) => e.EMAIL_DRIVER !== 'resend' || !!e.RESEND_WEBHOOK_SECRET, { message: 'RESEND_WEBHOOK_SECRET is required when EMAIL_DRIVER=resend', path: ['RESEND_WEBHOOK_SECRET'] })
  .refine((e) => e.CAPTCHA_DRIVER !== 'turnstile' || !!e.TURNSTILE_SECRET_KEY, { message: 'TURNSTILE_SECRET_KEY is required when CAPTCHA_DRIVER=turnstile', path: ['TURNSTILE_SECRET_KEY'] })
  .refine((e) => e.BILLING_DRIVER !== 'stripe' || (!!e.STRIPE_SECRET_KEY && !!e.STRIPE_WEBHOOK_SECRET && !!e.STRIPE_PRICE_ID), {
  message: 'STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_PRICE_ID are required when BILLING_DRIVER=stripe', path: ['BILLING_DRIVER'],
  });
export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

/**
 * Does this process run background work (timers, queue workers, scheduled jobs)? An `api` process hands it to the
 * `worker` only when Redis connects the two; without Redis nothing else could run it, so it stays in-process.
 */
export function runsBackground(env: Pick<Env, 'PROCESS_ROLE' | 'REDIS_URL'>): boolean {
  return env.PROCESS_ROLE !== 'api' || !env.REDIS_URL;
}
