import { Module } from '@nestjs/common';
import { AccountOperations } from './account.operations';
import { AccountService } from './account.service';
import { SettingsOperations } from './settings.operations';
import { SettingsRepository } from './settings.repository';
import { SettingsService } from './settings.service';

/** Settings (business 19.1-19.3): my account, firm and SP settings, bank accounts, fee schedule. */
@Module({
  providers: [SettingsRepository, SettingsService, SettingsOperations, AccountService, AccountOperations],
  exports: [SettingsService],
})
export class SettingsModule {}
