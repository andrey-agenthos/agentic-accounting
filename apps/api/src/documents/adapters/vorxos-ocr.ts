import { Logger } from '@nestjs/common';
import type { OcrJob, OcrProvider } from '../ports';
import { VorxosHttpError, isLocalUrl, type VorxosClient } from '../../statements/adapters/vorxos/client';
import { VORXOS_TYPE_OF_KIND, mapDocumentFailure, toOcrOutcome } from '../../statements/adapters/vorxos/contract';
import { ProviderRejectedError, type Storage } from '../../statements/ports';

/**
 * VorxOS OCR for issued invoices and supplier bills (business 09). One call per document: it creates the job from a
 * signed URL of our copy and waits for the result (webhook-delivered or polled) inside `extract`. The same
 * idempotency key is reused on a retry, so a repeated scan never spends a second credit.
 */
export class VorxosOcrProvider implements OcrProvider {
  private readonly log = new Logger('VorxosOcr');
  constructor(
    private readonly client: VorxosClient,
    private readonly storage: Storage,
    private readonly publicBaseUrl: string,
    private readonly opts: { pollMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> } = {},
  ) {}

  async extract(input: Parameters<OcrProvider['extract']>[0]): Promise<OcrJob> {
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    try {
      const source = input.storageKey && !(isLocalUrl(this.publicBaseUrl) && this.isRelative(await this.storage.signGet(input.storageKey, 3600)))
        ? { source_url: this.absolute(await this.storage.signGet(input.storageKey, 3600)) }
        : { file_base64: Buffer.from(input.bytes).toString('base64') };
      const { id } = await this.client.createJob({ document_type: VORXOS_TYPE_OF_KIND[input.kind], file_name: input.fileName, webhook_url: this.client.webhookUrl, language: 'bs', ...source }, input.idempotencyKey);
      const deadline = Date.now() + (this.opts.timeoutMs ?? 120_000);
      for (;;) {
        const outcome = toOcrOutcome(await this.client.getJob(id));
        if (outcome.status === 'FAILED') return { status: 'FAILED', reason: outcome.reason };
        if (outcome.status === 'COMPLETED') {
          return { status: 'COMPLETED', result: { detected_kind: outcome.detected ?? input.kind, fields: outcome.fields, confidence: outcome.confidence, lines: outcome.lines } };
        }
        if (Date.now() > deadline) throw new Error(`VorxOS OCR job ${id} did not finish in time`);
        await sleep(this.opts.pollMs ?? 2000);
      }
    } catch (e) {
      if (e instanceof ProviderRejectedError) {
        if (e.reason === 'INSUFFICIENT_CREDITS') this.log.error('VorxOS reports no credits left: top up the platform account');
        return { status: 'FAILED', reason: mapDocumentFailure(e.reason) };
      }
      if (e instanceof VorxosHttpError) this.log.warn(e.message);
      throw e; // the documents processor turns this into an INTERNAL failure and refunds
    }
  }

  /** Local storage hands out a path on our own API; VorxOS cannot fetch it from a dev machine, so the bytes are sent inline instead. */
  private isRelative(url: string): boolean { return !/^https?:\/\//.test(url); }

  private absolute(url: string): string {
    return /^https?:\/\//.test(url) ? url : `${this.publicBaseUrl.replace(/\/$/, '')}${url}`;
  }
}
