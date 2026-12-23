import { createApp } from '../app';
import { loadEnv } from '../env';
import { StatementBackfill } from '../statements/statement-backfill';

/**
 * Books the statements imported before they booked themselves and writes the expenses booked statements never got
 * (business 12.1.8). Without `--apply` it only reports what would change; nothing is written. Never part of a deploy.
 *
 *   pnpm --filter @sp/api statements:backfill                      dry run, every firm
 *   pnpm --filter @sp/api statements:backfill --firm <firmId>      dry run, one firm
 *   pnpm --filter @sp/api statements:backfill --apply [--firm …]   writes
 */
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const at = args.indexOf('--firm');
const firmId = at >= 0 ? args[at + 1] : undefined;
const known = args.every((a, i) => a === '--' || a === '--apply' || a === '--firm' || (at >= 0 && i === at + 1));
if (!known || (at >= 0 && !/^[0-9a-f-]{36}$/i.test(firmId ?? ''))) throw new Error('usage: statements:backfill [--apply] [--firm <firmId>]');

// Only this work: no queues, no timers, no AI calls.
const env = loadEnv({ ...process.env, STATEMENT_WORKER: 'off', AI_DRIVER: 'off', LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn' });
const app = await createApp(env);
let failed = false;
try {
  const result = await app.get(StatementBackfill, { strict: false }).run({ apply, ...(firmId ? { firmId } : {}) });
  for (const r of result) console.log(JSON.stringify(r));
  failed = result.some((r) => r.error);
  console.log(`${apply ? 'APPLIED' : 'DRY RUN, nothing written'}: ${result.length} entrepreneurs with statements, ${result.filter((r) => r.error).length} failed`);
} finally {
  await app.close();
}
process.exit(failed ? 1 : 0);
