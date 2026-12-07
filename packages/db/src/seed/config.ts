import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConfigEntry } from '@sp/domain';

const DIR = new URL('../../seed/config/', import.meta.url);

/**
 * The versioned config seed files (tech spec 02 §2.9): `seed/config/*.json`, each `{version, changelog, entries}`.
 * Changing a rule is a pull request that edits these files; there is no runtime editing in the MVP.
 */
export function loadSeedConfig(): ConfigEntry[] {
  return readdirSync(fileURLToPath(DIR))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .flatMap((f) => (JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) as { entries: ConfigEntry[] }).entries);
}
