import { Global, Inject, Injectable, Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { oauthAuthorizeDecide, oauthAuthorizePreview, oauthConnectionsList, oauthConnectionsRevoke } from '@sp/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { OperationRegistry } from '../platform/operations';
import { OAuthError, OAuthService } from './oauth.service';

/** The consent screen and the account page call these with the session cookie, like every other operation. */
@Injectable()
export class OAuthOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(OAuthService) private readonly oauth: OAuthService,
  ) {}

  onModuleInit(): void {
    this.registry.user(oauthAuthorizePreview, (ctx, { body }) => this.oauth.preview(ctx, body));
    this.registry.user(oauthAuthorizeDecide, (ctx, { body }) => this.oauth.decide(ctx, body));
    this.registry.user(oauthConnectionsList, async (ctx) => ({ items: await this.oauth.connections(ctx) }));
    this.registry.user(oauthConnectionsRevoke, async (ctx, { params }) => {
      await this.oauth.revokeConnection(ctx, params.id);
      return { ok: true as const };
    });
  }
}

/**
 * The protocol endpoints, outside the operation registry because they speak RFC 6749/7591/8414/9728 rather than our
 * envelope: discovery under `/.well-known` (the web server proxies it to us) and register/token/revoke under `/api/oauth`.
 * They take no cookies and are open to any origin (browser-based MCP clients run the flow from a page).
 */
@Injectable()
export class OAuthRoutes implements OnApplicationBootstrap {
  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(OAuthService) private readonly oauth: OAuthService,
  ) {}

  onApplicationBootstrap(): void {
    const app = this.host.httpAdapter.getInstance() as FastifyInstance;
    const cors = (reply: FastifyReply) => reply.header('access-control-allow-origin', '*').header('access-control-allow-headers', 'authorization, content-type, mcp-protocol-version').header('access-control-allow-methods', 'GET, POST, OPTIONS');
    const preflight = async (_req: FastifyRequest, reply: FastifyReply) => cors(reply).status(204).send();

    void app.register(async (scope) => {
      const as = async (_req: FastifyRequest, reply: FastifyReply) => cors(reply).header('cache-control', 'public, max-age=300').send(this.oauth.authorizationServerMetadata());
      const pr = async (_req: FastifyRequest, reply: FastifyReply) => cors(reply).header('cache-control', 'public, max-age=300').send(this.oauth.protectedResourceMetadata());
      for (const path of ['/oauth-authorization-server', '/oauth-authorization-server/api/mcp', '/openid-configuration']) {
        // openid-configuration: some clients only try that one; the same document answers it.
        scope.get(path, as);
        scope.options(path, preflight);
      }
      for (const path of ['/oauth-protected-resource', '/oauth-protected-resource/api/mcp']) {
        scope.get(path, pr);
        scope.options(path, preflight);
      }
    }, { prefix: '/.well-known' });

    void app.register(async (scope) => {
      // The token and revocation endpoints take form bodies (RFC 6749 §4.1.3; the app's form parser reads them); JSON is accepted too.
      scope.setErrorHandler((err, req, reply) => {
        cors(reply).header('cache-control', 'no-store');
        if (err instanceof OAuthError) return reply.status(err.status).send({ error: err.error, error_description: err.description });
        const status = (err as { statusCode?: number }).statusCode;
        if (status && status >= 400 && status < 500) return reply.status(400).send({ error: 'invalid_request', error_description: (err as Error).message });
        req.log.error({ err }, 'oauth endpoint failed');
        return reply.status(500).send({ error: 'server_error' });
      });
      const form = (req: FastifyRequest): Record<string, string> => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        return Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
      };
      for (const path of ['/register', '/token', '/revoke']) scope.options(path, preflight);
      scope.post('/register', async (req, reply) => cors(reply).header('cache-control', 'no-store').status(201).send(await this.oauth.register(req.body)));
      scope.post('/token', async (req, reply) => cors(reply).header('cache-control', 'no-store').header('pragma', 'no-cache').send(await this.oauth.token(form(req))));
      scope.post('/revoke', async (req, reply) => {
        await this.oauth.revoke(form(req));
        return cors(reply).status(200).send({});
      });
    }, { prefix: '/api/oauth' });
  }
}

@Global()
@Module({ providers: [OAuthService, OAuthOperations, OAuthRoutes], exports: [OAuthService] })
export class OAuthModule {}
