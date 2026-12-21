import { Inject, Injectable, Optional, type OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { verifyVorxosSignature, vorxosSignatureHeader } from '../statements/adapters/vorxos/client';
import { VorxosEmailEventSink } from '../statements/adapters/vorxos/webhook';
import { parseVorxosEmailEvent } from './email-events';
import { EmailMessagesService } from './email-messages.service';

/**
 * `POST /api/webhooks/vorxos/email`: the events about mail on a firm inbox (tech spec 12.3). VorxOS may also post them to
 * `/api/webhooks/vorxos` (one endpoint for every event); that route hands them here through `VorxosEmailEventSink`. Same signature as the job webhook,
 * computed over the raw body, so JSON is parsed here by hand. Without `VORXOS_WEBHOOK_SECRET` the route answers 503 and stores
 * nothing. Unknown inboxes answer 200 and are dropped (no probing of which addresses exist, business 25.2.5).
 */
@Injectable()
export class EmailWebhookRoute implements OnApplicationBootstrap {
  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(ENV) private readonly env: Env,
    @Inject(EmailMessagesService) private readonly messages: EmailMessagesService,
    @Optional() @Inject(VorxosEmailEventSink) private readonly sink?: VorxosEmailEventSink,
  ) {}

  onApplicationBootstrap(): void {
    // The same events, when VorxOS posts them to the job URL (already verified there).
    if (this.sink) this.sink.handle = async (body) => { const event = parseVorxosEmailEvent(body); return event ? this.messages.ingest(event) : 'invalid_event'; };
    const app = this.host.httpAdapter.getInstance() as FastifyInstance;
    void app.register(async (scope) => {
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));
      scope.post('/api/webhooks/vorxos/email', async (req, reply) => {
        const secret = this.env.VORXOS_WEBHOOK_SECRET;
        if (!secret) return reply.code(503).send({ error: 'webhook_not_configured' });
        const raw = typeof req.body === 'string' ? req.body : '';
        if (!verifyVorxosSignature(secret, raw, vorxosSignatureHeader(req.headers))) return reply.code(401).send({ error: 'invalid_signature' });
        let json: unknown;
        try { json = JSON.parse(raw); } catch { return reply.code(400).send({ error: 'invalid_json' }); }
        const event = parseVorxosEmailEvent(json);
        if (!event) return reply.code(400).send({ error: 'invalid_event' });
        const status = await this.messages.ingest(event);
        return reply.code(200).send({ ok: true, status });
      });
    });
  }
}
