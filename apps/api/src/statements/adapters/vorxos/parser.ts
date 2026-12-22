import { Logger } from '@nestjs/common';
import { ProviderRejectedError, type DocumentParser, type EmailJob, type ParserJob, type StatementKey } from '../../ports';
import { VorxosHttpError, type VorxosClient } from './client';
import { documentsOf, toEmailJob, toParserJob, type RawJob } from './contract';

/** The type by magic bytes, never by extension; VorxOS refuses anything it does not read as UNSUPPORTED_FORMAT. */
export function mimeOf(bytes: Uint8Array): string {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('latin1');
  if (head.includes('%PDF')) return 'application/pdf';
  if (head.startsWith('\x89PNG')) return 'image/png';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  return 'application/octet-stream';
}

/**
 * VorxOS bank-statement parser behind the `DocumentParser` port (tech spec 05 §5.4). The job is created with the file
 * itself. Results arrive by webhook (cached in the client) or by the processor's polling, which is the fallback. The
 * processor owns the platform-wide 10 jobs/min budget; this class only creates a job when it is told to.
 */
export class VorxosParser implements DocumentParser {
  private readonly log = new Logger('VorxosParser');
  constructor(private readonly client: VorxosClient) {}

  async createJob(input: { fileName: string; bytes: Uint8Array; idempotencyKey: string }): Promise<{ jobId: string }> {
    try {
      const { id } = await this.client.createJob({ document_type: 'BANK_STATEMENT', file_name: input.fileName, mime: mimeOf(input.bytes), bytes: input.bytes }, input.idempotencyKey);
      return { jobId: id };
    } catch (e) {
      if (e instanceof ProviderRejectedError && e.reason === 'INSUFFICIENT_CREDITS') this.log.error('VorxOS reports no credits left: top up the platform account (business 11.2 alerts the admin)');
      throw e;
    }
  }

  async getJob(jobId: string): Promise<ParserJob> {
    try {
      return toParserJob(await this.client.getJob(jobId), this.mismatch(jobId));
    } catch (e) {
      // The job does not exist (account change, expiry): the user re-uploads. Anything else is transient: the caller keeps polling.
      if (e instanceof VorxosHttpError && e.status === 404) return { status: 'FAILED', reason: 'INTERNAL' };
      throw e;
    }
  }

  async getEmailJob(jobId: string): Promise<EmailJob> {
    try {
      return toEmailJob(await this.client.getJob(jobId), this.mismatch(jobId));
    } catch (e) {
      if (e instanceof VorxosHttpError && e.status === 404) return { status: 'FAILED', reason: 'INTERNAL' };
      throw e;
    }
  }

  async deleteStatements(jobId: string, which: 'ALL' | StatementKey[]): Promise<void> {
    if (which === 'ALL') { await this.client.deleteJob(jobId); return; }
    let job: RawJob;
    try {
      job = await this.client.getJob(jobId);
    } catch (e) {
      if (e instanceof VorxosHttpError && e.status === 404) return; // the whole job is gone already
      throw e;
    }
    const { ids, othersLeft, missing } = documentsOf(job, which);
    // Deleted by an earlier try, or corrected at VorxOS since the import: said aloud, because then a copy may stay there.
    if (missing > 0) this.log.warn(`VorxOS job ${jobId}: ${missing} deleted statement(s) not found among its documents`);
    // Nothing else in it: the job goes too, with a multi-statement PDF VorxOS split.
    if (ids.length > 0 && !othersLeft) { await this.client.deleteJob(jobId); return; }
    for (const id of ids) await this.client.deleteDocument(id);
  }

  /** VorxOS read the document and we could not use it: that is ours to fix, so it is an error in the log. */
  private mismatch(jobId: string) {
    return (documentId: string, problem: string) => this.log.error(`VorxOS job ${jobId}, document ${documentId} could not be used: ${problem}`);
  }
}
