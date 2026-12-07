import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { AppError, STMT_MAX_FILE_MB } from '@sp/contracts';
import { eq, schema, type Database } from '@sp/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Env } from '../env';
import { chooseContext, loadContexts } from '../platform/access';
import type { AuthInstance } from '../platform/auth';
import { envelope } from '../platform/errors';
import { AUTH, DATABASE, ENV } from '../platform/tokens';
import { sniffMime } from '../documents/sniff';
import { verifyToken } from './adapters/storage';
import { EVENT_HUB, STORAGE, type EventHub, type Storage } from './ports';

const HEARTBEAT_MS = 25_000;

function toHeaders(req: FastifyRequest): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => h.append(k, x));
    else if (v !== undefined) h.set(k, v);
  }
  return h;
}

/**
 * Infrastructure routes that are not operations (tech spec 05 §5.3, §5.8):
 * - `PUT|GET /api/storage?key&e&s`: the local storage adapter's signed URLs (R2 serves these itself in production);
 * - `GET /api/events`: the live stream (SSE), session-authenticated, scoped to the active firm (and SP for SP users,
 *   assigned SPs for accountants), carrying ids and statuses only.
 */
@Injectable()
export class StatementsHttp implements OnApplicationBootstrap {
  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
    @Inject(AUTH) private readonly auth: AuthInstance,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    const app = this.host.httpAdapter.getInstance() as FastifyInstance;
    const limit = STMT_MAX_FILE_MB * 1024 * 1024 + 1024;
    void app.register(async (scope) => {
      scope.addContentTypeParser(['application/pdf', 'application/octet-stream', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'], { parseAs: 'buffer', bodyLimit: limit }, (_req, body, done) => done(null, body));
      scope.put('/api/storage', { bodyLimit: limit }, async (req, reply) => {
        const { key, e, s } = req.query as { key?: string; e?: string; s?: string };
        if (!key || !s || !verifyToken(this.env.AUTH_SECRET, 'PUT', key, Number(e), s)) return reply.status(403).send(envelope(new AppError('FORBIDDEN'), req.id));
        const body = req.body as Buffer;
        if (!Buffer.isBuffer(body) || body.byteLength === 0) return reply.status(400).send(envelope(new AppError('VALIDATION_FAILED'), req.id));
        await this.storage.put(key, body);
        return reply.status(204).send();
      });
      scope.get('/api/storage', async (req, reply) => {
        const { key, e, s } = req.query as { key?: string; e?: string; s?: string };
        if (!key || !s || !verifyToken(this.env.AUTH_SECRET, 'GET', key, Number(e), s)) return reply.status(403).send(envelope(new AppError('FORBIDDEN'), req.id));
        const bytes = await this.storage.read(key);
        if (!bytes) return reply.status(404).send(envelope(new AppError('NOT_FOUND'), req.id));
        // Statement PDFs, scanned documents and data exports (ZIP) share this signed route: the type follows the magic bytes.
        const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
        return reply.header('content-type', zipped ? 'application/zip' : (sniffMime(bytes) ?? 'application/pdf')).header('cache-control', 'private, no-store').send(Buffer.from(bytes));
      });
      scope.get('/api/events', async (req, reply) => this.stream(req, reply));
    });
  }

  private async stream(req: FastifyRequest, reply: import('fastify').FastifyReply): Promise<void> {
    const headers = toHeaders(req);
    const session = await this.auth.api.getSession({ headers });
    if (!session) return void reply.status(401).send(envelope(new AppError('UNAUTHENTICATED'), req.id));
    let active;
    try {
      const firmHeader = req.headers['x-firm-id'];
      active = chooseContext(await loadContexts(this.db, session.user.id), typeof firmHeader === 'string' ? firmHeader : undefined, null);
    } catch (e) {
      if (e instanceof AppError) return void reply.status(e.status).send(envelope(e, req.id));
      throw e;
    }
    if (!active) return void reply.status(403).send(envelope(new AppError('FORBIDDEN'), req.id));

    // An accountant hears about the SPs assigned to them only (the same rule as the data itself).
    const allowed = active.role === 'ACCOUNTANT'
      ? new Set((await this.db.runInScope({ firmId: active.firm_id, actor: { type: 'member', id: session.user.id } }, (tx) =>
          tx.select({ id: schema.spAssignment.spId }).from(schema.spAssignment).where(eq(schema.spAssignment.userId, session.user.id)))).map((r) => r.id))
      : undefined;

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    raw.write('retry: 5000\n: connected\n\n');
    const unsubscribe = this.hub.subscribe(
      { firmId: active.firm_id, spId: active.role === 'SP_USER' ? (active.sp_id ?? undefined) : undefined, spIds: allowed },
      (m, seq) => void raw.write(`id: ${seq}\nevent: message\ndata: ${JSON.stringify(m)}\n\n`),
    );
    const beat = setInterval(() => raw.write(': heartbeat\n\n'), HEARTBEAT_MS);
    const close = () => { clearInterval(beat); unsubscribe(); };
    req.raw.on('close', close);
  }
}
