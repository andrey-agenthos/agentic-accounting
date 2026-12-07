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
  /** Resend API key. Without it mail is written to the log instead of sent (development). */
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Knjigovodstvo SP <no-reply@example.com>'),
  /** Invitation validity (business `auth.invite_days`). */
  INVITE_DAYS: z.coerce.number().int().min(1).max(60).default(14),
  /** Statements slice (tech spec 05 §5.8): `memory` for tests, `local` writes under STORAGE_DIR; the R2 adapter is not built yet. */
  STORAGE_DRIVER: z.enum(['memory', 'local']).default('local'),
  STORAGE_DIR: z.string().default('.data/storage'),
  /** Drains the statement queue inside the API process (the worker app takes this over, tech spec 05 §5.1). */
  STATEMENT_WORKER: z.enum(['on', 'off']).default('on'),
  /** `stmt.provider_jobs_per_min` (business 11.2): provider job creations per minute, platform-wide. */
  STMT_PROVIDER_JOBS_PER_MIN: z.coerce.number().int().min(1).max(600).default(10),
  /** Authenticates the billing webhook of the stub provider (the Stripe adapter verifies its own signature). Unset: webhooks are refused. */
  BILLING_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** In-process maintenance (retention purges, export expiry, billing rollover); a scheduled worker takes this over. */
  MAINTENANCE: z.enum(['on', 'off']).default('on'),
  /** Rate limiting (tech spec 02 §2.10). Default: on, except under NODE_ENV=test. In-process windows until Redis exists. */
  RATE_LIMIT: z.enum(['on', 'off']).optional(),
  RATE_LIMIT_GENERAL_PER_MIN: z.coerce.number().int().min(1).default(600),
  /** Sign-in requests per IP per minute; per account the limit is 10 attempts per 15 minutes. */
  RATE_LIMIT_AUTH_PER_MIN: z.coerce.number().int().min(1).default(20),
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
}).refine((e) => e.PROCESS_ROLE !== 'worker' || !!e.REDIS_URL, { message: 'REDIS_URL is required when PROCESS_ROLE=worker', path: ['REDIS_URL'] })
  .refine((e) => e.CAPTCHA_DRIVER !== 'turnstile' || !!e.TURNSTILE_SECRET_KEY, { message: 'TURNSTILE_SECRET_KEY is required when CAPTCHA_DRIVER=turnstile', path: ['TURNSTILE_SECRET_KEY'] });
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
