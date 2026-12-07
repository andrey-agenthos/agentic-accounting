import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { invitationsAccept, invitationsAcceptSignedIn, invitationsPreview } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { InvitationsService } from './invitations.service';

/** The link is the credential: these run without a firm context and look the invitation up by the token's hash. */
@Injectable()
export class InvitationsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(InvitationsService) private readonly service: InvitationsService,
  ) {}

  onModuleInit(): void {
    this.registry.public(invitationsPreview, (ctx, { body }) => this.service.preview(ctx.db, body.token));
    this.registry.public(invitationsAccept, async (ctx, { body }) => {
      await this.service.acceptNew(ctx.db, ctx.requestId, body);
      return { ok: true as const };
    });
    this.registry.user(invitationsAcceptSignedIn, async (ctx, { body }) => {
      await this.service.acceptSignedIn(ctx.db, ctx.requestId, ctx.user, body.token);
      return { ok: true as const };
    });
  }
}
