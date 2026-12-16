/**
 * Playwright's API web server: drops and recreates the e2e database, applies the bootstrap SQL and the migrations,
 * seeds the demo firm, then runs the API. Its output also goes to .logs/api.log, where tests read the mail that the
 * log email driver prints (verification codes, invitation links).
 */
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrateDatabase } from '@sp/db';
import { API_LOG, E2E_DB, PG_SUPER_URL, apiEnv } from '../support/env';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const apiDir = `${root}apps/api`;

async function resetDatabase(): Promise<void> {
  const admin = new pg.Client({ connectionString: `${PG_SUPER_URL}/postgres` });
  await admin.connect();
  try {
    await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [E2E_DB]);
    await admin.query(`DROP DATABASE IF EXISTS "${E2E_DB}"`);
    await admin.query(`CREATE DATABASE "${E2E_DB}"`);
  } finally {
    await admin.end();
  }
  const db = new pg.Client({ connectionString: `${PG_SUPER_URL}/${E2E_DB}` });
  await db.connect();
  try {
    await db.query(readFileSync(`${root}packages/db/bootstrap/00-roles.sql`, 'utf8'));
  } finally {
    await db.end();
  }
  await migrateDatabase(apiEnv['DATABASE_OWNER_URL']!);
}

function run(args: string[], log?: NodeJS.WritableStream): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(`${apiDir}/node_modules/.bin/tsx`, args, { cwd: apiDir, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...apiEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => {
        process.stdout.write(chunk);
        log?.write(chunk);
      });
    }
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal));
  });
}

await resetDatabase();
if ((await run(['src/cli/seed-dev.ts'])) !== 0) throw new Error('seed failed');
mkdirSync(dirname(API_LOG), { recursive: true });
const log = createWriteStream(API_LOG, { flags: 'w' });
process.exit(await run(['src/main.ts'], log));
