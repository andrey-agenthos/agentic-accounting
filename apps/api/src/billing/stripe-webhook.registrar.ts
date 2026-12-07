import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import { HOSTED_BILLING, type HostedBilling } from './billing.ports';
import { StripeEvents } from './stripe-events.service';

/**
 * `POST /api/webhooks/stripe`. Stripe signs the exact bytes it sends, so this route keeps the body as a string (its own
 * encapsulated scope) and verifies the signature before anything is parsed or stored. Only mounted with the Stripe driver.
 * 400: bad signature; 500: processing failed (Stripe retries); 200: applied, duplicate or not ours to handle.
 */
@Injectable()
export class StripeWebhookRegistrar implements OnApplicationBootstrap {
  private readonly log = new Logger('StripeWebhook');

  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(HOSTED_BILLING) private readonly hosted: HostedBilling | null,
    @Inject(StripeEvents) private readonly events: StripeEvents,
  ) {}

  onApplicationBootstrap(): void {
    const hosted = this.hosted;
    if (!hosted) return;
    const app = this.host.httpAdapter.getInstance() as FastifyInstance;
    void app.register(
      async (scope) => {
        scope.removeAllContentTypeParsers();
        scope.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => done(null, body));
        scope.post('/webhooks/stripe', async (req, reply) => {
          const raw = typeof req.body === 'string' ? req.body : '';
          const signature = req.headers['stripe-signature'];
          let event;
          try {
            event = hosted.parseWebhook(raw, typeof signature === 'string' ? signature : undefined);
          } catch {
            return reply.status(400).send({ error: { code: 'INVALID_SIGNATURE' } });
          }
          try {
            const outcome = await this.events.handle(event);
            this.log.log(`${event.type} ${event.id}: ${outcome}`);
            return { received: true, outcome };
          } catch (err) {
            req.log.error({ err, event: event.id }, 'stripe event failed');
            return reply.status(500).send({ error: { code: 'PROCESSING_FAILED' } });
          }
        });
      },
      { prefix: '/api' },
    );
  }
}
