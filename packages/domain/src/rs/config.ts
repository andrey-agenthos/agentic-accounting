/** Versioned rule values (business 02 §2.1). No RS legal number lives in code: code asks "the value valid on date D". */
export type ConfigEntry = { key: string; value: unknown; valid_from: string; valid_to?: string | null };

/** `CONFIG_MISSING(key, date)`: there is no fallback to a hardcoded value or to an older year (AC-2.1.1). */
export class ConfigMissingError extends Error {
  constructor(readonly key: string, readonly date: string) {
    super(`CONFIG_MISSING(${key}, ${date})`);
  }
}

export type ConfigSnapshot = Record<string, { value: unknown; valid_from: string }>;

/** A reader pinned to one date that remembers every row it used: the calculation snapshot (tech spec 02 §2.9). */
export type ConfigReader = {
  get<T>(key: string): T;
  has(key: string): boolean;
  snapshot(): ConfigSnapshot;
};

export class ConfigStore {
  private readonly byKey = new Map<string, ConfigEntry[]>();

  constructor(entries: readonly ConfigEntry[]) {
    for (const e of entries) {
      const list = this.byKey.get(e.key) ?? [];
      list.push(e);
      this.byKey.set(e.key, list);
    }
    for (const [key, list] of this.byKey) {
      list.sort((a, b) => a.valid_from.localeCompare(b.valid_from));
      for (let i = 1; i < list.length; i++) {
        const prev = list[i - 1]!;
        if (prev.valid_to == null || prev.valid_to >= list[i]!.valid_from) throw new Error(`Config rows of ${key} overlap`);
      }
    }
  }

  find(key: string, date: string): ConfigEntry | undefined {
    return this.byKey.get(key)?.find((e) => e.valid_from <= date && (e.valid_to == null || e.valid_to >= date));
  }

  asOf(date: string): ConfigReader {
    const used: ConfigSnapshot = {};
    return {
      get: <T>(key: string): T => {
        const e = this.find(key, date);
        if (!e) throw new ConfigMissingError(key, date);
        used[key] = { value: e.value, valid_from: e.valid_from };
        return e.value as T;
      },
      has: (key) => this.find(key, date) !== undefined,
      snapshot: () => ({ ...used }),
    };
  }
}
