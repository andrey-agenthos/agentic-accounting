import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { authChangeEmail, authResendCode, authSignUp, authUsernameAvailable, authVerifyEmail, firmCreate, firmFinishOnboarding } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { RegistrationService } from './registration.service';

/** Sign-up, the 6-digit email code and the first firm (business 05 §5.1, tech spec 04 §4.8). */
@Injectable()
export class RegistrationOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(RegistrationService) private readonly service: RegistrationService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.public(authSignUp, (ctx, { body }) => s.signUp(ctx, body));
    r.public(authVerifyEmail, async (ctx, { body }) => {
      await s.verify(ctx, body);
      return { ok: true as const };
    });
    r.public(authResendCode, (ctx, { body }) => s.resend(ctx, body));
    r.public(authChangeEmail, (ctx, { body }) => s.changeEmail(ctx, body));
    r.public(authUsernameAvailable, async (ctx, { params }) => ({ available: await s.usernameAvailable(ctx, params.username) }));
    r.user(firmCreate, (ctx, { body }) => s.createFirm(ctx, body));
    r.scoped(firmFinishOnboarding, async (ctx) => {
      await s.finishOnboarding(ctx);
      return { ok: true as const };
    });
  }
}
