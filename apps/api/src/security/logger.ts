import { LogController, type FastifyServerOptions } from 'fastify';
import type { Env } from '../env';

/** Field names that may hold personal data or secrets; redacted wherever they appear up to three levels deep (tech spec 10 §10.3). */
const SENSITIVE = [
  'password', 'new_password', 'current_password', 'token', 'captcha_token', 'secret', 'authorization', 'cookie', 'set-cookie',
  'jmbg', 'iban', 'account_number', 'bank_account', 'email', 'name', 'owner_name', 'ownerName', 'phone', 'address',
];

export const REDACT_PATHS = SENSITIVE.flatMap((k) => {
  const key = /^[a-z_]+$/i.test(k) ? k : `["${k}"]`;
  return [key, `*.${key}`, `*.*.${key}`, `*.*.*.${key}`];
});

/**
 * pino JSON options for Fastify: `request_id` on every request line (Fastify's `reqId`, renamed), the URL without its
 * query string, and the redaction list above. `firm_id`, `sp_id` and `actor` are added by the request pipeline.
 */
export function loggerOptions(env: Pick<Env, 'LOG_LEVEL' | 'APP_RELEASE'>, stream?: { write(msg: string): void }): FastifyServerOptions['logger'] {
  if (env.LOG_LEVEL === 'silent' && !stream) return false;
  return {
    level: env.LOG_LEVEL,
    base: { service: 'api', ...(env.APP_RELEASE ? { release: env.APP_RELEASE } : {}) },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    serializers: {
      req: (req: { method?: string; url?: string; ip?: string }) => ({ method: req.method, path: req.url?.split('?')[0], remote_address: req.ip }),
    },
    ...(stream ? { stream } : {}),
  } as FastifyServerOptions['logger'];
}

/** Fastify's request id label is `reqId`; every log line of ours says `request_id`. */
export const requestLogController = () => new LogController({ requestIdLogLabel: 'request_id' });
