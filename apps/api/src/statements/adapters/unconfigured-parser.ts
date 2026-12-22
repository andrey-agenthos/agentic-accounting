import { Logger } from '@nestjs/common';
import { ProviderRejectedError, type DocumentParser, type EmailJob, type ParserJob } from '../ports';

/**
 * Production without a real parser (`PARSER_DRIVER` is not `vorxos`). The fake parser must never run here: it invents a
 * synthetic statement whatever the file holds, and its lines would be matched against the SP's real invoices and
 * obligations. Every upload fails at once instead, and the missing configuration is logged.
 */
export class UnconfiguredDocumentParser implements DocumentParser {
  private readonly log = new Logger('UnconfiguredDocumentParser');

  async createJob(): Promise<{ jobId: string }> {
    this.log.error('statement upload refused: no statement parser configured (set PARSER_DRIVER=vorxos and the VORXOS_* values)');
    throw new ProviderRejectedError('INTERNAL', 'no statement parser configured');
  }

  async getJob(): Promise<ParserJob> {
    return { status: 'FAILED', reason: 'INTERNAL' };
  }

  async getEmailJob(): Promise<EmailJob> {
    return { status: 'FAILED', reason: 'INTERNAL' };
  }

  /** Nothing can be deleted at a provider we cannot reach: the deletion waits until one is configured. */
  async deleteStatements(): Promise<void> {
    throw new Error('no statement parser configured');
  }
}
