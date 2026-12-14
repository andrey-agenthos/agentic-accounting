import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

/**
 * Hosted bootstrap (Railway pre-deploy): runs `bootstrap/00-roles.sql` as the superuser in `DATABASE_BOOTSTRAP_URL`,
 * then sets each role's password to the one in its connection URL, so the three URLs are the single source of truth.
 * Idempotent; without `DATABASE_BOOTSTRAP_URL` it does nothing (local development uses docker-entrypoint-initdb.d).
 */
const ROLE_URLS = {
  app_owner: 'DATABASE_OWNER_URL',
  app_user: 'DATABASE_URL',
  app_system: 'DATABASE_SYSTEM_URL',
} as const;

const bootstrapUrl = process.env.DATABASE_BOOTSTRAP_URL;
if (!bootstrapUrl) {
  console.log('DATABASE_BOOTSTRAP_URL not set, bootstrap skipped');
  process.exit(0);
}

const admin = new Client({ connectionString: bootstrapUrl });
await admin.connect();
try {
  await admin.query(
    readFileSync(fileURLToPath(new URL('../../bootstrap/00-roles.sql', import.meta.url)), 'utf8'),
  );
  for (const [role, variable] of Object.entries(ROLE_URLS)) {
    const value = process.env[variable];
    if (!value) continue;
    const url = new URL(value);
    if (decodeURIComponent(url.username) !== role)
      throw new Error(`${variable} must connect as ${role}`);
    // ALTER ROLE takes no bind parameters; format() with %L quotes the literal on the server.
    const { rows } = await admin.query<{ stmt: string }>('SELECT format($1, $2::text) AS stmt', [
      `ALTER ROLE ${role} PASSWORD %L`,
      decodeURIComponent(url.password),
    ]);
    await admin.query(rows[0]!.stmt);
  }
  console.log('bootstrap applied');
} finally {
  await admin.end();
}
