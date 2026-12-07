import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { AppError, buildOpenApi, can, operations, type AnyOperation, type Role } from '@sp/contracts';
import type { Database } from '@sp/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Env } from '../env';
import { assertWritable } from '../billing/lockout';
import { assertSpAccess, chooseContext, loadContexts } from './access';
import type { AuthInstance } from './auth';
import { registerHealth } from '../security/health';
import { fieldErrorsOf, installErrorHandling } from './errors';
import { OperationRegistry, type Binding, type PublicContext, type ScopedContext, type UserContext } from './operations';
import { AUTH, DATABASE, ENV } from './tokens';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function toHeaders(req: FastifyRequest): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => h.append(k, x));
    else if (v !== undefined) h.set(k, v);
  }
  return h;
}

function parse<S extends z.ZodType>(schema: S | undefined, value: unknown): z.infer<S> | undefined {
  if (!schema) return undefined;
  const r = schema.safeParse(value ?? {});
  if (!r.success) throw new AppError('VALIDATION_FAILED', undefined, fieldErrorsOf(r.error));
  return r.data;
}

/**
 * Generates one Fastify route per operation of the contract registry and runs the request pipeline of tech spec 02 §2.3:
 * origin check, session, context, permission, validation, scoped transaction, handler. The only hand-written routes
 * are the health probes and the OpenAPI document.
 */
@Injectable()
export class OperationRegistrar implements OnApplicationBootstrap {
  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AUTH) private readonly auth: AuthInstance,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    const names = new Set(operations.map((o) => o.name));
    const missing = operations.filter((o) => !this.registry.bindings.has(o.name)).map((o) => o.name);
    const extra = [...this.registry.bindings.keys()].filter((n) => !names.has(n));
    if (missing.length > 0 || extra.length > 0) {
      throw new Error(`Operation handlers out of sync with contracts. Missing: [${missing}] Unknown: [${extra}]`);
    }
    const app = this.host.httpAdapter.getInstance() as FastifyInstance;
    registerHealth(app, this.db, this.env);
    const openapi = buildOpenApi(operations, { title: 'SP bookkeeping API', version: '0.1.0' });
    // Its own encapsulated scope: the envelope error and not-found handlers apply to /api only, next to Nest's defaults.
    void app.register(
      async (scope) => {
        installErrorHandling(scope);
        scope.get('/openapi.json', async () => openapi);
        for (const binding of this.registry.bindings.values()) {
          scope.route({ method: binding.op.method, url: binding.op.path, handler: async (req, reply) => this.run(binding, req, reply) });
        }
      },
      { prefix: '/api' },
    );
  }

  private checkOrigin(req: FastifyRequest): void {
    if (SAFE_METHODS.has(req.method)) return;
    const origin = req.headers.origin;
    // Browsers always send Origin on cross-origin and on same-origin unsafe requests; its absence means a non-browser client.
    if (origin && !this.env.WEB_ORIGINS.includes(origin)) throw new AppError('ORIGIN_NOT_ALLOWED');
  }

  private async run(binding: Binding, req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
    const { op } = binding;
    this.checkOrigin(req);
    const headers = toHeaders(req);
    const cookies: string[] = [];
    const base: PublicContext = { requestId: req.id, env: this.env, db: this.db, headers, ip: req.ip, setCookies: (c) => cookies.push(...c) };

    const finish = (output: unknown) => {
      if (cookies.length > 0) void reply.header('set-cookie', cookies);
      void reply.status(/\.(create|invite)$/.test(op.name) ? 201 : 200);
      return op.output.parse(output);
    };
    const params = () => parse(op.params as z.ZodType | undefined, req.params);
    const body = () => parse(op.body as z.ZodType | undefined, req.body);

    if (binding.kind === 'public') {
      const input = { params: params(), body: body() };
      return finish(await binding.handler(base as never, input));
    }

    const session = await this.auth.api.getSession({ headers });
    if (!session) throw new AppError('UNAUTHENTICATED');
    const user = { id: session.user.id, email: session.user.email, name: session.user.name };
    const userCtx: UserContext = { ...base, user };

    if (binding.kind === 'user') {
      const input = { params: params(), body: body() };
      return finish(await binding.handler(userCtx as never, input));
    }

    // Scoped: firm- or SP-level operation.
    const parsedParams = params() as { spId?: string } | undefined;
    const spId = op.scope === 'sp' ? (parsedParams?.spId ?? null) : null;
    const contexts = await loadContexts(this.db, user.id);
    if (contexts.length === 0) throw new AppError('FORBIDDEN');
    const firmHeader = req.headers['x-firm-id'];
    const active = chooseContext(contexts, typeof firmHeader === 'string' ? firmHeader : undefined, spId);
    if (!active) throw new AppError('NOT_FOUND');
    const role: Role = active.role;
    if (op.permission && !can(role, op.permission)) throw new AppError('FORBIDDEN');
    const parsedBody = body();

    const actor = { type: role === 'SP_USER' ? ('sp_user' as const) : ('member' as const), id: user.id };
    req.firmId = active.firm_id;
    req.log = req.log.child({ firm_id: active.firm_id, sp_id: spId ?? undefined, actor: actor.id });
    const after: Array<() => Promise<void>> = [];
    const output = await this.db.runInScope(
      { firmId: active.firm_id, spId: role === 'SP_USER' ? (active.sp_id ?? undefined) : undefined, actor },
      async (tx) => {
        if (spId) await assertSpAccess(tx, { role, userId: user.id, firmId: active.firm_id }, spId);
        // Business 19.4, 19.6: an expired, closed or ended workspace accepts no new bookings (billing and exports stay open).
        if (!op.read && !op.allowWhenReadOnly) await assertWritable(tx, { firmId: active.firm_id, spId });
        const ctx: ScopedContext = { ...userCtx, tx, firmId: active.firm_id, role, actor, spId, afterCommit: (fn) => after.push(fn) };
        return binding.handler(ctx as never, { params: parsedParams, body: parsedBody });
      },
    );
    req.log.info({ operation: op.name }, 'operation handled');
    for (const fn of after) {
      await fn().catch((err: unknown) => req.log.error({ err }, 'after-commit task failed'));
    }
    return finish(output);
  }
}

export type { AnyOperation };
