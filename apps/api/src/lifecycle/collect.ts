import { sql, type Tx } from '@sp/db';
import { toCsv } from './csv';
import type { ZipEntry } from './zip';

const IDENT = /^[a-z][a-z0-9_]*$/;
/** Never exported as a table: the audit log has its own file, exports are not part of themselves, secrets stay out. */
const SKIP = new Set(['audit_event', 'data_export']);

type Raw = Record<string, unknown>;

/** Every table that carries `sp_id`, so a table added by a later slice is exported without touching this file (AC-19.1). */
export async function spTables(tx: Tx): Promise<string[]> {
  const r = await tx.execute(sql`SELECT DISTINCT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'sp_id' ORDER BY table_name`);
  return (r.rows as { table_name: string }[]).map((x) => x.table_name).filter((t) => IDENT.test(t) && !SKIP.has(t));
}

async function dump(tx: Tx, table: string, where: ReturnType<typeof sql>): Promise<{ columns: string[]; rows: Raw[] }> {
  const r = await tx.execute(sql`SELECT * FROM ${sql.raw(`"${table}"`)} WHERE ${where}`);
  const rows = r.rows as Raw[];
  const columns = r.fields.map((f) => f.name);
  return { columns, rows };
}

/** The SP's own data as CSV files plus a manifest (business 19.5). The JMBG is masked, as everywhere in the API. */
export async function collectSp(tx: Tx, spId: string): Promise<{ entries: ZipEntry[]; counts: Record<string, number>; uploadKeys: { key: string; name: string }[] }> {
  const entries: ZipEntry[] = [];
  const counts: Record<string, number> = {};
  const add = (name: string, d: { columns: string[]; rows: Raw[] }) => {
    entries.push({ name: `data/${name}.csv`, data: Buffer.from(toCsv(d.columns, d.rows), 'utf8') });
    counts[name] = d.rows.length;
  };
  const sp = await dump(tx, 'sp', sql`id = ${spId}`);
  for (const row of sp.rows) if (typeof row['jmbg'] === 'string') row['jmbg'] = `${'*'.repeat(9)}${(row['jmbg'] as string).slice(-4)}`;
  add('sp', sp);
  for (const t of await spTables(tx)) add(t, await dump(tx, t, sql`sp_id = ${spId}`));
  add('audit_log', await dump(tx, 'audit_event', sql`sp_id = ${spId}`));
  const uploads = await tx.execute(sql`SELECT storage_key, file_name FROM statement_upload WHERE sp_id = ${spId} AND status NOT IN ('PENDING_UPLOAD','DELETED')`);
  const uploadKeys = (uploads.rows as { storage_key: string; file_name: string }[]).map((u) => ({ key: u.storage_key, name: u.file_name }));
  return { entries, counts, uploadKeys };
}
