import { Global, Module } from '@nestjs/common';
import { seedConfig, type ConfigReader } from '@sp/db';

export const CONFIG = Symbol('CONFIG');

/**
 * Platform configuration, read as of a date (business 02, tech spec 02 §2.9). Bound to the versioned seed files; the
 * `config_value` table adapter replaces this provider when that slice lands.
 */
@Global()
@Module({
  providers: [{ provide: CONFIG, useFactory: (): ConfigReader => seedConfig() }],
  exports: [CONFIG],
})
export class ConfigModule {}
