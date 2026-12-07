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
  WEB_ORIGINS: z.string().min(1).transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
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
