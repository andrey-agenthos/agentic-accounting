import { Logger } from '@nestjs/common';
import type { OcrJob, OcrProvider } from '../ports';
import { VorxosHttpError, type VorxosClient } from '../../statements/adapters/vorxos/client';
import { VORXOS_TYPE_OF_KIND, mapDocumentFailure, toOcrOutcome } from '../../statements/adapters/vorxos/contract';
import { ProviderRejectedError } from '../../statements/ports';

/**
 * VorxOS OCR for issued invoices and supplier bills (business 09). One call per document: it creates the job with
 * the file and waits for the result (webhook-delivered or polled) inside `extract`. The same
 * idempotency key is reused on a retry, so a repeated scan never spends a second credit.
 */
export class VorxosOcrProvider implements OcrProvider {
  private readonly log = new Logger('VorxosOcr');
  constructor(
    private readonly client: VorxosClient,
    private readonly opts: { pollMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> } = {},
  ) {}

  async extract(input: Parameters<OcrProvider['extract']>[0]): Promise<OcrJob> {
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    try {
      const { id } = await this.client.createJob({ document_type: VORXOS_TYPE_OF_KIND[input.kind], file_name: input.fileName, mime: input.mime, bytes: input.bytes }, input.idempotencyKey);
      const deadline = Date.now() + (this.opts.timeoutMs ?? 120_000);
      for (;;) {
        const outcome = toOcrOutcome(await this.client.getJob(id), input.kind, (doc, problem) => this.log.error(`VorxOS job ${id}, document ${doc} could not be used: ${problem}`));
        if (outcome.status === 'FAILED') return { status: 'FAILED', reason: outcome.reason };
        if (outcome.status === 'COMPLETED') {
          return { status: 'COMPLETED', result: { detected_kind: input.kind, fields: outcome.fields, confidence: outcome.confidence, lines: outcome.lines } };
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
}
