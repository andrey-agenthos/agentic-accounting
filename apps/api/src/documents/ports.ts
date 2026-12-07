import type { DocumentFailure, DocumentKind, DocumentMime, ExtractedFields, ExtractedLine } from '@sp/contracts';

/** Ports of the documents slice (tech spec 05 §5.11). Storage, the upload scanner and the event hub are the statements slice's ports. */
export const OCR_PROVIDER = Symbol('OCR_PROVIDER');
export const CREDIT_BILLING = Symbol('CREDIT_BILLING');

/**
 * What the provider returns, normalized (never stored raw as the model, tech spec 05 §5.4). Confidence is 0..1 per
 * field; a field the provider could not read is `null`.
 */
export type OcrResult = {
  /** The provider's own opinion of the type; a mismatch with the requested kind refunds the scan (business 9.3.3). */
  detected_kind: DocumentKind;
  fields: ExtractedFields;
  confidence: Record<string, number>;
  lines: ExtractedLine[];
};
export type OcrJob = { status: 'COMPLETED'; result: OcrResult } | { status: 'FAILED'; reason: DocumentFailure };

/** VorxOS OCR (business 9, 11.1): one call per document; the real adapter polls its job inside `extract`. */
export interface OcrProvider {
  extract(input: { kind: DocumentKind; fileName: string; mime: DocumentMime; bytes: Uint8Array; idempotencyKey: string; storageKey?: string }): Promise<OcrJob>;
}

/** Payment for credit packs belongs to billing (tech spec 05 §5.9); services only ask it to charge. */
export interface CreditBilling {
  charge(input: { firmId: string; packId: string; credits: number }): Promise<{ reference: string }>;
}
