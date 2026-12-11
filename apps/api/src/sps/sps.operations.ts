import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  spsActivate, spsCategoryHistory, spsCreate, spsDelete, spsGet, spsList, spsSetCategory, spsUpdate,
  spUsersDisable, spUsersEnable, spUsersInvite, spUsersResend, spUsersRevoke,
} from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { SpsService } from './sps.service';

@Injectable()
export class SpsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(SpsService) private readonly service: SpsService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(spsList, (ctx, { body }) => s.list(ctx, body));
    r.scoped(spsCreate, (ctx, { body }) => s.create(ctx, body as typeof body & { name: string }));
    r.scoped(spsGet, (ctx, { params }) => s.get(ctx, params.spId));
    r.scoped(spsUpdate, (ctx, { params, body }) => s.update(ctx, params.spId, body));
    r.scoped(spsSetCategory, (ctx, { params, body }) => s.setCategory(ctx, params.spId, body));
    r.scoped(spsCategoryHistory, (ctx, { params }) => s.categoryHistory(ctx, params.spId));
    r.scoped(spsActivate, (ctx, { params, body }) => s.activate(ctx, params.spId, body.expected_version));
    r.scoped(spsDelete, async (ctx, { params }) => {
      await s.deleteDraft(ctx, params.spId);
      return { ok: true as const };
    });
    r.scoped(spUsersInvite, (ctx, { params, body }) => s.inviteUser(ctx, params.spId, body.email));
    r.scoped(spUsersResend, (ctx, { params }) => s.resendInvitation(ctx, params.spId));
    r.scoped(spUsersRevoke, (ctx, { params }) => s.revokeInvitation(ctx, params.spId));
    r.scoped(spUsersDisable, (ctx, { params }) => s.disableUser(ctx, params.spId));
    r.scoped(spUsersEnable, (ctx, { params }) => s.enableUser(ctx, params.spId));
  }
}
