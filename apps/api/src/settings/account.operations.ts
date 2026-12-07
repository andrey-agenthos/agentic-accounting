import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { accountDelete, accountExport, accountGet, accountPreferences, accountUpdate } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { AccountService } from './account.service';

@Injectable()
export class AccountOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(AccountService) private readonly service: AccountService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.user(accountGet, (ctx) => s.get(ctx));
    r.user(accountUpdate, (ctx, { body }) => s.update(ctx, body));
    r.user(accountPreferences, (ctx, { body }) => s.setPreferences(ctx, body));
    r.user(accountExport, (ctx) => s.exportPersonal(ctx));
    r.user(accountDelete, async (ctx) => {
      await s.deleteAccount(ctx);
      return { ok: true as const };
    });
  }
}
