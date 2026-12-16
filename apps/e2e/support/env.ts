/**
 * The e2e stack: its own database on the dev Postgres (docker compose), an API and a Vite server on ports that do not
 * clash with `pnpm dev`. Every run starts from a dropped and re-seeded database.
 */
export const E2E_DB = process.env.E2E_DB ?? 'sp_e2e';
export const PG_HOST = process.env.E2E_PG_HOST ?? 'localhost:5432';
export const PG_SUPER_URL = process.env.E2E_PG_SUPER_URL ?? `postgres://postgres:postgres@${PG_HOST}`;
export const API_PORT = Number(process.env.E2E_API_PORT ?? 3101);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5183);
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const API_URL = `http://localhost:${API_PORT}`;
export const API_LOG = new URL('../.logs/api.log', import.meta.url).pathname;

/** Password of every seeded user (apps/api/src/cli/seed-dev.ts). */
export const SEED_PASSWORD = 'demo-password-123';
export const USERS = {
  owner: 'owner@demo.ba',
  accountant: 'racunovodja@demo.ba',
  sp: 'preduzetnik@demo.ba',
} as const;
export type Role = keyof typeof USERS;

const role = (name: string) => `postgres://${name}:${name}@${PG_HOST}/${E2E_DB}`;

/** Environment of the API process: every outside service on its stand-in, nothing read from apps/api/.env. */
export const apiEnv: Record<string, string> = {
  NODE_ENV: 'development',
  PORT: String(API_PORT),
  LOG_LEVEL: 'info',
  DATABASE_URL: role('app_user'),
  DATABASE_SYSTEM_URL: role('app_system'),
  DATABASE_OWNER_URL: role('app_owner'),
  AUTH_SECRET: 'e2e-only-secret-0123456789abcdef-0123456789',
  API_BASE_URL: WEB_URL,
  WEB_ORIGINS: WEB_URL,
  EMAIL_DRIVER: 'log',
  EMAIL_INBOUND_DOMAIN: 'in.e2e.test',
  REGISTRATION_MODE: 'open',
  STORAGE_DRIVER: 'memory',
  PARSER_DRIVER: 'fake',
  AI_DRIVER: 'off',
  BILLING_DRIVER: 'stub',
  CAPTCHA_DRIVER: 'off',
  RATE_LIMIT: 'off',
  STATEMENT_WORKER: 'on',
  MAINTENANCE: 'off',
};
