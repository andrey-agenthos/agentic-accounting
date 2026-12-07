import { Injectable } from '@nestjs/common';
import { loadSeedConfig } from '@sp/db';
import { AppError } from '@sp/contracts';
import { ConfigMissingError, ConfigStore, monthStart, type ConfigReader, type DueShift } from '@sp/domain';

/** The rule values of business 02, read from the versioned seed files (tech spec 02 §2.9). */
@Injectable()
export class RsConfig {
  readonly store = new ConfigStore(loadSeedConfig());

  asOf(date: string): ConfigReader {
    return this.store.asOf(date);
  }

  /** Holidays of the year of `date`; a missing year is `CONFIG_MISSING`, never a silent fallback (business 02 §2.5). */
  holidays(year: number): Set<string> {
    return new Set(this.store.asOf(monthStart(year, 1)).get<string[]>('rs.holidays'));
  }

  dueShift(cfg: ConfigReader): DueShift {
    return cfg.get<DueShift>('rs.contributions.due_shift');
  }
}

/** Domain `ConfigMissingError` as the API error with the key and date (an admin-visible alert, AC-2.1.1). */
export function asAppError(e: unknown): unknown {
  return e instanceof ConfigMissingError ? new AppError('CONFIG_MISSING', { key: e.key, date: e.date }) : e;
}
