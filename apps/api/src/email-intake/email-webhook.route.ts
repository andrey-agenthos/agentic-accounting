import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { verifyVorxosSignature } from '../statements/adapters/vorxos/client';
import { VorxosEmailEventSchema } from './email-events';
import { EmailMessagesService } from './email-messages.service';

/**
 * `POST /api/webhooks/vorxos/email`: the events about mail on a firm inbox (tech spec 12.3). Same signature as the job webhook,
 * computed over the raw body, so JSON is parsed here by hand. Without `VORXOS_WEBHOOK_SECRET` the route answers 503 and stores
 * nothing. Unknown inboxes answer 200 and are dropped (no probing of which addresses exist, business 25.2.5).
 */
@Injectable()
export class EmailWebhookRoute implements OnApplicationBootstrap {
  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(ENV) private readonly env: Env,
    @Inject(EmailMessagesService) private readonly messages: EmailMessagesService,
  ) {}

  onApplicationBootstrap(): void {
    const app = this.host.httpAdapter.getInstance() as FastifyInstance;
    void app.register(async (scope) => {
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));
      scope.post('/api/webhooks/vorxos/email', async (req, reply) => {
        const secret = this.env.VORXOS_WEBHOOK_SECRET;
        if (!secret) return reply.code(503).send({ error: 'webhook_not_configured' });
        const raw = typeof req.body === 'string' ? req.body : '';
        const sig = req.headers['x-vorxos-signature'];
        if (!verifyVorxosSignature(secret, raw, Array.isArray(sig) ? sig[0] : sig)) return reply.code(401).send({ error: 'invalid_signature' });
        let json: unknown;
        try { json = JSON.parse(raw); } catch { return reply.code(400).send({ error: 'invalid_json' }); }
        const event = VorxosEmailEventSchema.safeParse(json);
        if (!event.success) return reply.code(400).send({ error: 'invalid_event' });
        const status = await this.messages.ingest(event.data);
        return reply.code(200).send({ ok: true, status });
      });
    });
  }
}
