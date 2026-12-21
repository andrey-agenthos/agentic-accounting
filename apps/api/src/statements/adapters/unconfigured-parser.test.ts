import { describe, expect, it } from 'vitest';
import { UnconfiguredOcrProvider } from '../../documents/adapters/unconfigured-ocr';
import { ProviderRejectedError } from '../ports';
import { UnconfiguredDocumentParser } from './unconfigured-parser';

/** Production without VorxOS: uploads fail instead of the fake inventing a statement or document fields. */
describe('unconfigured providers', () => {
  it('the statement parser refuses every job so the upload fails at once', async () => {
    const p = new UnconfiguredDocumentParser();
    await expect(p.createJob()).rejects.toBeInstanceOf(ProviderRejectedError);
    await expect(p.createJob()).rejects.toMatchObject({ reason: 'INTERNAL' });
    expect(await p.getJob()).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
  });

  it('the OCR provider fails every scan', async () => {
    expect(await new UnconfiguredOcrProvider().extract()).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
  });
});
