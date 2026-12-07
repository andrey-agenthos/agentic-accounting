import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConfigEntry } from '@sp/domain';
import { CONFIG_ROWS_BILLING, CONFIG_ROWS_RS } from './config-files';

const DIR = new URL('../../seed/config/', import.meta.url);

/**
 * Every `seed/config/*.json` as `ConfigEntry[]` (taxes ConfigService). Files use `entries` (rs) or `rows` (billing, holidays).
 */
export function loadSeedConfig(): ConfigEntry[] {
  return readdirSync(fileURLToPath(DIR))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .flatMap((f) => {
      const j = JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) as { entries?: ConfigEntry[]; rows?: ConfigEntry[] };
      return j.entries ?? j.rows ?? [];
    });
}

/**
 * Platform configuration (business 02): versioned seed files in `packages/db/seed/config/*.json` with the shape of
 * `config_value` rows. Until the `config_value` table and its ConfigService exist, this is the source of truth, read
 * with the same rule: the row whose range contains the date, never a fallback (business 2.1).
 */
export type ConfigRow = { key: string; valid_from: string; valid_to?: string | null | undefined; value: unknown };

export class ConfigMissing extends Error {
  constructor(readonly key: string, readonly asOf: string) {
    super(`CONFIG_MISSING ${key} @ ${asOf}`);
  }
}

export type ConfigReader = {
  get<T = unknown>(key: string, asOf: string): T;
  has(key: string, asOf: string): boolean;
  /** Keys with a given prefix valid on the date, e.g. `rs.salary.avg_gross_monthly.` -> suffixes. */
  keysWithPrefix(prefix: string, asOf: string): string[];
};

export function configReader(rows: readonly ConfigRow[]): ConfigReader {
  const valid = (r: ConfigRow, asOf: string) => r.valid_from <= asOf && (r.valid_to == null || r.valid_to >= asOf);
  const find = (key: string, asOf: string) => rows.find((r) => r.key === key && valid(r, asOf));
  return {
    get<T>(key: string, asOf: string): T {
      const row = find(key, asOf);
      if (!row) throw new ConfigMissing(key, asOf);
      return row.value as T;
    },
    has: (key, asOf) => find(key, asOf) !== undefined,
    keysWithPrefix: (prefix, asOf) => rows.filter((r) => r.key.startsWith(prefix) && valid(r, asOf)).map((r) => r.key.slice(prefix.length)),
  };
}

/** The seed files merged into one reader. */
export const seedConfig = (): ConfigReader => configReader([...CONFIG_ROWS_RS, ...CONFIG_ROWS_BILLING]);
