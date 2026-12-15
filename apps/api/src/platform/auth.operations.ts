import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { AppError, authMe, authSignIn, authSignOut } from '@sp/contracts';
import { loadContexts, chooseContext } from './access';
import type { AuthInstance } from './auth';
import { OperationRegistry } from './operations';
import { AUTH } from './tokens';
import type { SecurityServices } from '../security/security';
import { SECURITY } from '../security/tokens';
import { RegistrationService } from '../registration/registration.service';

const ACCOUNT_ATTEMPTS = 10;
const ACCOUNT_WINDOW_MS = 15 * 60_000;

/** `auth.*` operations over the in-process auth library (its own HTTP routes are never mounted). */
@Injectable()
export class AuthOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(AUTH) private readonly auth: AuthInstance,
    @Inject(SECURITY) private readonly security: SecurityServices,
    @Inject(RegistrationService) private readonly registration: RegistrationService,
  ) {}

  onModuleInit(): void {
    this.registry.public(authSignIn, async (ctx, { body }) => {
      const { captcha_token: captchaToken, email: identifier, password } = body;
      // The address or the username (business 05 §5.1.1).
      const credentials = { email: await this.registration.emailOfIdentifier(ctx.db, identifier), password };
      const { limiter, gate } = this.security;
      // Per account limit next to the per IP one of the request hook (tech spec 02 §2.10).
      if (!(await limiter.hit(`auth:id:${credentials.email.toLowerCase()}`, ACCOUNT_ATTEMPTS, ACCOUNT_WINDOW_MS)).allowed) throw new AppError('RATE_LIMITED');
      // After repeated failures the next attempt needs a captcha (tech spec 04 §4.4).
      await gate.check({ afterFailures: { identifier: credentials.email } }, captchaToken, ctx.ip);
      const res = await this.auth.api.signInEmail({ body: credentials, headers: ctx.headers, asResponse: true });
      // Right password, address not verified yet: a fresh code goes out and the web app shows the code screen.
      if (res.status === 403) {
        await this.registration.resendForSignIn(ctx.db, credentials.email);
        throw new AppError('EMAIL_NOT_VERIFIED', { email: credentials.email });
      }
      if (!res.ok) {
        await gate.recordFailure(credentials.email, ctx.ip);
        throw new AppError(res.status === 429 ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS');
      }
      await gate.recordSuccess(credentials.email, ctx.ip);
      ctx.setCookies(res.headers.getSetCookie());
      return { ok: true as const };
    });

    this.registry.user(authSignOut, async (ctx) => {
      const res = await this.auth.api.signOut({ headers: ctx.headers, asResponse: true });
      ctx.setCookies(res.headers.getSetCookie());
      return { ok: true as const };
    });

    this.registry.user(authMe, async (ctx) => {
      const contexts = await loadContexts(ctx.db, ctx.user.id);
      const header = ctx.headers.get('x-firm-id') ?? undefined;
      let active = null;
      try {
        active = chooseContext(contexts, header, null);
      } catch {
        active = null; // several firms and none chosen: the client shows a switcher
      }
      const onboarding = await this.registration.onboardingState(ctx.db, ctx.user, active?.firm_id ?? null, active?.role ?? null, contexts.length > 0);
      return { user: ctx.user, contexts, active, ...onboarding };
    });
  }
}
