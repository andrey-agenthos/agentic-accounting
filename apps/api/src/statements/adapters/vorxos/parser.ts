import { Logger } from '@nestjs/common';
import { ProviderRejectedError, type DocumentParser, type EmailJob, type ParserJob, type Storage } from '../../ports';
import type { VorxosClient } from './client';
import { toEmailJob, toParserJob } from './contract';
import { VorxosHttpError, isLocalUrl } from './client';

const SIGNED_URL_TTL_S = 3600;

/**
 * VorxOS bank-statement parser behind the `DocumentParser` port (tech spec 05 §5.4). The job is created from a
 * short-lived signed URL of OUR copy of the file (bytes are inlined only when the caller has no storage key). Results
 * arrive by webhook (cached in the client) or by the processor's polling, which is the fallback. The processor owns the
 * platform-wide 10 jobs/min budget; this class only creates a job when it is told to.
 */
export class VorxosParser implements DocumentParser {
  private readonly log = new Logger('VorxosParser');
  constructor(private readonly client: VorxosClient, private readonly storage: Storage, private readonly publicBaseUrl: string) {}

  async createJob(input: { fileName: string; bytes: Uint8Array; idempotencyKey: string; storageKey?: string }): Promise<{ jobId: string }> {
    try {
      const source = input.storageKey && !(isLocalUrl(this.publicBaseUrl) && this.isRelative(await this.storage.signGet(input.storageKey, SIGNED_URL_TTL_S)))
        ? { source_url: this.absolute(await this.storage.signGet(input.storageKey, SIGNED_URL_TTL_S)) }
        : { file_base64: Buffer.from(input.bytes).toString('base64') };
      const { id } = await this.client.createJob({ document_type: 'BANK_STATEMENT', file_name: input.fileName, webhook_url: this.client.webhookUrl, language: 'bs', ...source }, input.idempotencyKey);
      return { jobId: id };
    } catch (e) {
      if (e instanceof ProviderRejectedError && e.reason === 'INSUFFICIENT_CREDITS') this.log.error('VorxOS reports no credits left: top up the platform account (business 11.2 alerts the admin)');
      throw e;
    }
  }

  async getJob(jobId: string): Promise<ParserJob> {
    try {
      return toParserJob(await this.client.getJob(jobId));
    } catch (e) {
      // The job does not exist (account change, expiry): the user re-uploads. Anything else is transient: the caller keeps polling.
      if (e instanceof VorxosHttpError && e.status === 404) return { status: 'FAILED', reason: 'INTERNAL' };
      throw e;
    }
  }

  async getEmailJob(jobId: string): Promise<EmailJob> {
    try {
      return toEmailJob(await this.client.getJob(jobId));
    } catch (e) {
      if (e instanceof VorxosHttpError && e.status === 404) return { status: 'FAILED', reason: 'INTERNAL' };
      throw e;
    }
  }

  /** Local storage hands out a path on our own API; VorxOS cannot fetch it from a dev machine, so the bytes are sent inline instead. */
  private isRelative(url: string): boolean { return !/^https?:\/\//.test(url); }

  private absolute(url: string): string {
    return /^https?:\/\//.test(url) ? url : `${this.publicBaseUrl.replace(/\/$/, '')}${url}`;
  }
}
