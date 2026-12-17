import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { fileURLToPath } from 'node:url';
import * as schema from './schema';

export type Schema = typeof schema;
type Db = NodePgDatabase<Schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type Actor = { type: 'member' | 'sp_user' | 'system'; id: string | null };
/** `spId` is set for sp_user sessions (and system jobs that choose to narrow): it switches on the restrictive RLS layer. */
export type Scope = { firmId: string; spId?: string | undefined; actor: Actor };

export type DatabaseOptions = {
  /** `app_user`: DML, no BYPASSRLS. The normal path. */
  url: string;
  /** `app_system`: BYPASSRLS, for `runCrossFirm` only. */
  systemUrl?: string | undefined;
  max?: number;
  /**
   * Called when an idle pooled connection fails (Postgres restarted, network dropped). pg already discards the
   * client; without a listener the pool's `error` event would crash the process. Defaults to `console.error`.
   */
  onPoolError?: (err: Error, pool: 'user' | 'system') => void;
};

const defaultPoolError = (err: Error, pool: 'user' | 'system'): void => {
  console.error(`postgres ${pool} pool: idle client error: ${err.message}`);
};

/**
 * The only way app code reaches the database (tech spec 03 §3.2). There is no exported pool and no query method
 * outside a transaction that has set the RLS context with `SET LOCAL` semantics (`set_config(..., true)`).
 */
export class Database {
  private readonly pool: Pool;
  private readonly systemPool: Pool | undefined;
  private readonly db: Db;
  private readonly systemDb: Db | undefined;

  constructor(opts: DatabaseOptions) {
    const onPoolError = opts.onPoolError ?? defaultPoolError;
    this.pool = new Pool({ connectionString: opts.url, max: opts.max ?? 10 });
    this.pool.on('error', (err) => onPoolError(err, 'user'));
    this.db = drizzle(this.pool, { schema });
    if (opts.systemUrl) {
      this.systemPool = new Pool({ connectionString: opts.systemUrl, max: 3 });
      this.systemPool.on('error', (err) => onPoolError(err, 'system'));
      this.systemDb = drizzle(this.systemPool, { schema });
    }
  }

  /** Firm (and, for sp_user sessions, SP) scoped transaction. */
  runInScope<T>(scope: Scope, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT
        set_config('app.firm_id', ${scope.firmId}, true),
        set_config('app.sp_id', ${scope.spId ?? ''}, true),
        set_config('app.actor_type', ${scope.actor.type}, true),
        set_config('app.actor_id', ${scope.actor.id ?? ''}, true)`);
      return fn(tx);
    });
  }

  /** Before a firm is chosen: sees only the user's own memberships (policy `self_lookup`). */
  runAsUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.user_id', ${userId}, true)`);
      return fn(tx);
    });
  }

  /**
   * Platform jobs and seeds only (BYPASSRLS). Greppable on purpose; every use is listed in the allowlist test.
   * `reason` documents the call site.
   */
  runCrossFirm<T>(reason: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    void reason;
    if (!this.systemDb) throw new Error('runCrossFirm needs a systemUrl');
    return this.systemDb.transaction(fn);
  }

  /**
   * Escape hatch for the auth library, whose tables (user, session, account, verification) are global and have no RLS.
   * Never use it for tenant data.
   */
  authDb(): Db {
    return this.db;
  }

  /** Readiness probe. */
  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async close(): Promise<void> {
    await this.pool.end();
    await this.systemPool?.end();
  }
}

/** Applies the committed migrations as `app_owner` (tech spec 03 §3.1). */
export async function migrateDatabase(ownerUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: ownerUrl, max: 1 });
  pool.on('error', (err) => defaultPoolError(err, 'user'));
  try {
    await migrate(drizzle(pool), { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  } finally {
    await pool.end();
  }
}
