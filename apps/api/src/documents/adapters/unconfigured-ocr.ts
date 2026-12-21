import { Logger } from '@nestjs/common';
import type { OcrJob, OcrProvider } from '../ports';

/**
 * Production without a real OCR provider (`PARSER_DRIVER` is not `vorxos`). The fake OCR must never run here: it
 * invents fields ("Primjer Net d.o.o.", a made-up total) whatever the document holds. The scan fails instead.
 */
export class UnconfiguredOcrProvider implements OcrProvider {
  private readonly log = new Logger('UnconfiguredOcrProvider');

  async extract(): Promise<OcrJob> {
    this.log.error('document scan refused: no OCR provider configured (set PARSER_DRIVER=vorxos and the VORXOS_* values)');
    return { status: 'FAILED', reason: 'INTERNAL' };
  }
}
