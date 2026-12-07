import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { AppError, authMe, authSignIn, authSignOut } from '@sp/contracts';
import { loadContexts, chooseContext } from './access';
import type { AuthInstance } from './auth';
import { OperationRegistry } from './operations';
import { AUTH } from './tokens';

/** `auth.*` operations over the in-process auth library (its own HTTP routes are never mounted). */
@Injectable()
export class AuthOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(AUTH) private readonly auth: AuthInstance,
  ) {}

  onModuleInit(): void {
    this.registry.public(authSignIn, async (ctx, { body }) => {
      const res = await this.auth.api.signInEmail({ body, headers: ctx.headers, asResponse: true });
      if (!res.ok) throw new AppError(res.status === 429 ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS');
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
      return { user: ctx.user, contexts, active };
    });
  }
}
