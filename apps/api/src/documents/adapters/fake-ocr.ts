import { createHash } from 'node:crypto';
import type { DocumentFailure, ExtractedFields } from '@sp/contracts';
import type { OcrJob, OcrProvider, OcrResult } from '../ports';

const EMPTY: ExtractedFields = {
  number: null, issued_at: null, due_at: null, counterparty_name: null, counterparty_tax_id: null, counterparty_address: null, counterparty_country: null,
  counterparty_account: null, currency: null, total: null, vat_amount: null, payment_reference: null, suggested_category: null, notes: null,
};

/**
 * Offline stand-in for VorxOS (no network, no credits). A test steers it by embedding a marker in the file bytes:
 * `%FAKE-OCR{json}` returns exactly that result, `%FAKE-OCR-FAIL:<reason>` fails the job. Without a marker it returns
 * a plausible document derived from the content hash, so the dev stack shows a full flow.
 */
export class FakeOcrProvider implements OcrProvider {
  readonly calls: { fileName: string; kind: string }[] = [];

  async extract(input: Parameters<OcrProvider['extract']>[0]): Promise<OcrJob> {
    this.calls.push({ fileName: input.fileName, kind: input.kind });
    const text = Buffer.from(input.bytes).toString('latin1');
    const fail = /%FAKE-OCR-FAIL:([A-Z_]+)/.exec(text);
    if (fail) return { status: 'FAILED', reason: fail[1] as DocumentFailure };
    const marked = /%FAKE-OCR(\{[\s\S]*\})/.exec(text);
    if (marked) {
      const partial = JSON.parse(marked[1]!) as Partial<OcrResult>;
      return { status: 'COMPLETED', result: { detected_kind: input.kind, fields: { ...EMPTY, ...partial.fields }, confidence: partial.confidence ?? {}, lines: partial.lines ?? [], ...(partial.detected_kind ? { detected_kind: partial.detected_kind } : {}) } };
    }
    const h = createHash('sha256').update(input.bytes).digest();
    const total = (50 + (h[0]! * 7 + h[1]!) % 900).toFixed(2);
    const day = String(1 + (h[2]! % 27)).padStart(2, '0');
    return {
      status: 'COMPLETED',
      result: {
        detected_kind: input.kind,
        fields: {
          ...EMPTY, number: `${100 + (h[3]! % 900)}/26`, issued_at: `2026-11-${day}`, due_at: `2026-12-${day}`, counterparty_name: 'Primjer Net d.o.o.',
          counterparty_tax_id: '4400000000001', currency: 'BAM', total, suggested_category: input.kind === 'SUPPLIER_BILL' ? 'Usluge' : null,
        },
        confidence: { number: 0.96, issued_at: 0.93, due_at: 0.7, counterparty_name: 0.9, counterparty_tax_id: 0.88, total: 0.97 },
        lines: [{ description: 'Usluge', quantity: '1', unit_price: total, amount: total }],
      },
    };
  }
}

/** Packs are free on this branch: billing (tech spec 05 §5.9) replaces it. */
export class StubCreditBilling {
  async charge(input: { firmId: string; packId: string }): Promise<{ reference: string }> {
    return { reference: `stub:${input.firmId}:${input.packId}` };
  }
}
