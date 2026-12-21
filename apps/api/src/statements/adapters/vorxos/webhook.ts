import { Inject, Injectable, Optional, type OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import { StatementProcessor } from '../../processing/statement-processor';
import { VORXOS_CLIENT, vorxosSignatureHeader, vorxosWebhookJobId, type VorxosClient } from './client';

/**
 * `POST /api/webhooks/vorxos` (tech spec 05 §5.4). The raw body is what is signed, so JSON is parsed here by hand.
 * An invalid signature is a 401 and nothing else happens; a valid one is answered 200 at once and the job is re-read
 * in the background (the body only tells us which job). Duplicate deliveries are harmless: re-reading is idempotent.
 * A signed event without a job (VorxOS's `PING` test) is acknowledged and ignored.
 */
export function registerVorxosWebhook(app: FastifyInstance, client: VorxosClient, onJob: (jobId: string) => void = () => {}): void {
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));
    scope.post('/api/webhooks/vorxos', async (req, reply) => {
      const raw = typeof req.body === 'string' ? req.body : '';
      if (!client.verifySignature(raw, vorxosSignatureHeader(req.headers))) return reply.status(401).send({ ok: false });
      let body: unknown;
      try { body = JSON.parse(raw); } catch { return reply.status(400).send({ ok: false }); }
      const jobId = vorxosWebhookJobId(body);
      if (!jobId) return reply.status(200).send({ ok: true, ignored: true });
      void client.onWebhook(jobId).then(() => onJob(jobId)).catch(() => { /* the poller is the fallback */ });
      return reply.status(200).send({ ok: true });
    });
  });
}

@Injectable()
export class VorxosWebhookHttp implements OnApplicationBootstrap {
  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Optional() @Inject(VORXOS_CLIENT) private readonly client: VorxosClient | null,
    @Optional() @Inject(StatementProcessor) private readonly processor?: StatementProcessor,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.client) return;
    registerVorxosWebhook(this.host.httpAdapter.getInstance() as FastifyInstance, this.client, () => this.processor?.kick());
  }
}
