import { Inject, Injectable, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { EmailEventsService, type ResendEvent } from './email-events.service';
import { verifySvix } from './svix';

/**
 * `POST /api/webhooks/resend`. A hand-written route (the contract registry is for the browser API): the signature is
 * computed over the raw body, so this scope parses JSON as a string and verifies before anything is parsed or stored.
 * Without `RESEND_WEBHOOK_SECRET` the route answers 503 and records nothing.
 */
@Injectable()
class ResendWebhookRoute implements OnApplicationBootstrap {
  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(ENV) private readonly env: Env,
    @Inject(EmailEventsService) private readonly events: EmailEventsService,
  ) {}

  onApplicationBootstrap(): void {
    const app = this.host.httpAdapter.getInstance() as FastifyInstance;
    void app.register(async (scope) => {
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
      scope.post('/api/webhooks/resend', async (req, reply) => {
        const secret = this.env.RESEND_WEBHOOK_SECRET;
        if (!secret) return reply.code(503).send({ error: 'webhook_not_configured' });
        const raw = typeof req.body === 'string' ? req.body : '';
        const h = req.headers;
        const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
        if (!verifySvix(secret, { id: one(h['svix-id']), timestamp: one(h['svix-timestamp']), signature: one(h['svix-signature']) }, raw)) {
          return reply.code(401).send({ error: 'invalid_signature' });
        }
        let event: ResendEvent;
        try {
          event = JSON.parse(raw) as ResendEvent;
        } catch {
          return reply.code(400).send({ error: 'invalid_json' });
        }
        if (typeof event.type !== 'string') return reply.code(400).send({ error: 'invalid_event' });
        const status = await this.events.handle(String(one(h['svix-id'])), event);
        return reply.code(200).send({ ok: true, status });
      });
    });
  }
}

@Module({ providers: [EmailEventsService, ResendWebhookRoute], exports: [EmailEventsService] })
export class EmailWebhookModule {}
