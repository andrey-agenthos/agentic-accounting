import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { Database, migrateDatabase } from '../database';

export type TestDatabase = {
  db: Database;
  /** Superuser URL: for arranging data that app roles may not touch. */
  adminUrl: string;
  ownerUrl: string;
  urls: { user: string; system: string; owner: string };
  /** Runs a statement as the superuser: arranges what app roles may not do (for example tampering with the audit log). */
  exec: (statement: string) => Promise<void>;
  stop: () => Promise<void>;
};

const roleUrl = (c: StartedPostgreSqlContainer, role: string) =>
  `postgres://${role}:${role}@${c.getHost()}:${c.getPort()}/${c.getDatabase()}`;

/** A real Postgres 17 with the bootstrap roles and every migration applied (tech spec 10: Testcontainers). */
export async function startTestDatabase(): Promise<TestDatabase> {
  const container = await new PostgreSqlContainer('postgres:17-alpine').withDatabase('sp').start();
  const admin = new Client({ connectionString: container.getConnectionUri() });
  await admin.connect();
  await admin.query(readFileSync(fileURLToPath(new URL('../../bootstrap/00-roles.sql', import.meta.url)), 'utf8'));
  await admin.end();
  const urls = { user: roleUrl(container, 'app_user'), system: roleUrl(container, 'app_system'), owner: roleUrl(container, 'app_owner') };
  await migrateDatabase(urls.owner);
  const db = new Database({ url: urls.user, systemUrl: urls.system });
  return {
    db, adminUrl: container.getConnectionUri(), ownerUrl: urls.owner, urls,
    exec: async (statement) => {
      const c = new Client({ connectionString: container.getConnectionUri() });
      await c.connect();
      try { await c.query(statement); } finally { await c.end(); }
    },
    stop: async () => { await db.close(); await container.stop(); },
  };
}
