import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  firmBankAccountsCreate, firmBankAccountsDelete, firmBankAccountsList, firmBankAccountsUpdate, firmSettingsGet, firmSettingsUpdate,
  spBankAccountsCreate, spBankAccountsDelete, spBankAccountsList, spBankAccountsUpdate, spFeeAdd, spFeeRemove, spFeeUpdate, spSettingsGet, spSettingsUpdate,
} from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { SettingsService } from './settings.service';

@Injectable()
export class SettingsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(SettingsService) private readonly service: SettingsService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(firmSettingsGet, (ctx) => s.getFirm(ctx));
    r.scoped(firmSettingsUpdate, (ctx, { body }) => s.updateFirm(ctx, body));
    r.scoped(firmBankAccountsList, (ctx) => s.listFirmAccounts(ctx));
    r.scoped(firmBankAccountsCreate, (ctx, { body }) => s.createFirmAccount(ctx, body));
    r.scoped(firmBankAccountsUpdate, (ctx, { params, body }) => s.updateFirmAccount(ctx, params.id, body));
    r.scoped(firmBankAccountsDelete, async (ctx, { params }) => {
      await s.deleteFirmAccount(ctx, params.id);
      return { ok: true as const };
    });
    r.scoped(spSettingsGet, (ctx, { params }) => s.getSp(ctx, params.spId), { provision: (ctx, { params }) => s.ensureSp(ctx, params.spId) });
    r.scoped(spSettingsUpdate, (ctx, { params, body }) => s.updateSp(ctx, params.spId, body));
    r.scoped(spFeeAdd, (ctx, { params, body }) => s.addFee(ctx, params.spId, body));
    r.scoped(spFeeUpdate, (ctx, { params, body }) => s.updateFee(ctx, params.spId, params.id, body));
    r.scoped(spFeeRemove, (ctx, { params }) => s.removeFee(ctx, params.spId, params.id));
    r.scoped(spBankAccountsList, (ctx, { params }) => s.listSpAccounts(ctx, params.spId));
    r.scoped(spBankAccountsCreate, (ctx, { params, body }) => s.createSpAccount(ctx, params.spId, body));
    r.scoped(spBankAccountsDelete, async (ctx, { params }) => { await s.deleteSpAccount(ctx, params.spId, params.id); return { ok: true as const }; });
    r.scoped(spBankAccountsUpdate, (ctx, { params, body }) => s.updateSpAccount(ctx, params.spId, params.id, body));
  }
}
