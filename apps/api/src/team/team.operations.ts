import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  teamAssign, teamChangeRole, teamDisable, teamEnable, teamInvite, teamList, teamRemove, teamResend, teamRevoke,
} from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { TeamService } from './team.service';

@Injectable()
export class TeamOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(TeamService) private readonly service: TeamService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(teamList, (ctx) => s.list(ctx));
    r.scoped(teamInvite, (ctx, { body }) => s.invite(ctx, body));
    r.scoped(teamResend, (ctx, { params }) => s.resend(ctx, params.id));
    r.scoped(teamRevoke, async (ctx, { params }) => {
      await s.revoke(ctx, params.id);
      return { ok: true as const };
    });
    r.scoped(teamChangeRole, (ctx, { params, body }) => s.changeRole(ctx, params.id, body.expected_version, body.role));
    r.scoped(teamDisable, (ctx, { params, body }) => s.disable(ctx, params.id, body.expected_version));
    r.scoped(teamEnable, (ctx, { params, body }) => s.enable(ctx, params.id, body.expected_version));
    r.scoped(teamRemove, async (ctx, { params }) => {
      await s.remove(ctx, params.id);
      return { ok: true as const };
    });
    r.scoped(teamAssign, (ctx, { params, body }) => s.assign(ctx, params.id, body));
  }
}
