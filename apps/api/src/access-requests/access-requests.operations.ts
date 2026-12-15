import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  accessRequestsDecide,
  accessRequestsReviewPreview,
  accessRequestsSignupPreview,
  accessRequestsSubmit,
  platformPublicConfig,
} from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { AccessRequestsService } from './access-requests.service';

/** The request form, the operator's review page and the sign-up link (business 27, tech spec 15 §15.5). All public. */
@Injectable()
export class AccessRequestsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(AccessRequestsService) private readonly service: AccessRequestsService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.public(platformPublicConfig, async (ctx) => ({
      registration_mode: ctx.env.REGISTRATION_MODE,
    }));
    r.public(accessRequestsSubmit, (ctx, { body }) => s.submit(ctx, body));
    r.public(accessRequestsReviewPreview, (ctx, { body }) => s.reviewPreview(ctx, body.token));
    r.public(accessRequestsDecide, (ctx, { body }) => s.decide(ctx, body));
    r.public(accessRequestsSignupPreview, (ctx, { body }) => s.signupPreview(ctx, body.token));
  }
}
