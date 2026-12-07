import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { AppError } from '@sp/contracts';
import type { Database } from '@sp/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Env } from '../env';
import type { AuthInstance } from '../platform/auth';
import { envelope, installErrorHandling } from '../platform/errors';
import { OperationRegistry } from '../platform/operations';
import { AUTH, DATABASE, ENV } from '../platform/tokens';
import { callTool } from './mcp.executor';
import { buildTools, type McpTool } from './mcp.tools';

const RATE_LIMIT = 120; // calls per user per minute
const WINDOW_MS = 60_000;

/**
 * Read-only MCP endpoint (tech spec 04 §4.6): `POST /mcp`, stateless streamable HTTP, one SDK server per request.
 * Tools are generated from the operation registry, never listed by hand. Clients authenticate with a Better Auth
 * session token as `Authorization: Bearer`; cookies are ignored on purpose, so a browser can never drive this endpoint.
 */
@Injectable()
export class McpService implements OnApplicationBootstrap {
  private tools: McpTool[] = [];
  private readonly hits = new Map<string, { n: number; reset: number }>();

  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AUTH) private readonly auth: AuthInstance,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Tool names currently exposed (used by tests and diagnostics). */
  toolNames(): string[] {
    return this.tools.map((t) => t.name);
  }

  onApplicationBootstrap(): void {
    this.tools = buildTools(this.registry.bindings.values());
    const app = this.host.httpAdapter.getInstance() as FastifyInstance;
    // Own encapsulated scope under the `/mcp` prefix so its error and not-found handlers do not clash with Nest's.
    void app.register(async (scope) => {
      installErrorHandling(scope);
      scope.post('', (req, reply) => this.handle(req, reply));
      // Stateless mode: no server-initiated stream and no session to delete.
      const notAllowed = async (_req: FastifyRequest, reply: FastifyReply) => reply.status(405).header('allow', 'POST').send({ error: 'Method not allowed' });
      scope.get('', notAllowed);
      scope.delete('', notAllowed);
    }, { prefix: '/mcp' });
  }

  private limited(userId: string): boolean {
    const now = Date.now();
    const h = this.hits.get(userId);
    if (!h || h.reset <= now) {
      this.hits.set(userId, { n: 1, reset: now + WINDOW_MS });
      return false;
    }
    h.n += 1;
    return h.n > RATE_LIMIT;
  }

  private async handle(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const origin = req.headers.origin;
    if (origin && !this.env.WEB_ORIGINS.includes(origin)) throw new AppError('ORIGIN_NOT_ALLOWED');
    const authorization = req.headers.authorization;
    if (!authorization?.toLowerCase().startsWith('bearer ')) throw new AppError('UNAUTHENTICATED');
    const headers = new Headers({ authorization });
    const session = await this.auth.api.getSession({ headers });
    if (!session) throw new AppError('UNAUTHENTICATED');
    const user = { id: session.user.id, email: session.user.email, name: session.user.name };
    if (this.limited(user.id)) throw new AppError('RATE_LIMITED');

    const server = new Server({ name: 'sp-bookkeeping', version: '0.1.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: this.tools.map((t) => ({
        name: t.name,
        description: `${t.binding.op.name} (read-only)${t.binding.op.permission ? `; needs ${t.binding.op.permission}` : ''}`,
        inputSchema: t.inputJsonSchema as { type: 'object' },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      })),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (call) => {
      const tool = this.tools.find((t) => t.name === call.params.name);
      if (!tool) return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: { code: 'NOT_FOUND', message: `Unknown tool ${call.params.name}` } }) }] };
      try {
        const out = await callTool(this.db, this.env, tool, { user, headers, requestId: req.id }, call.params.arguments);
        return { content: [{ type: 'text' as const, text: JSON.stringify(out) }] };
      } catch (err) {
        if (err instanceof AppError) return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(envelope(err, req.id)) }] };
        req.log.error({ err }, 'mcp tool failed');
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(envelope(new AppError('INTERNAL'), req.id)) }] };
      }
    });

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  }
}
