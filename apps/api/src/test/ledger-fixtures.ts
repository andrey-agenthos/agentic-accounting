import { newId, schema } from '@sp/db';
import type { Harness } from './harness';

/** One bank statement line (direction OUT/IN) for an SP, so entries and expenses can reference a real `statement_line`. */
export async function bankLine(h: Harness, firmId: string, spId: string, opts: { direction: 'IN' | 'OUT'; amount: string; postedAt: string; description?: string; counterpartyAccount?: string }): Promise<string> {
  return h.t.db.runCrossFirm('test fixture', async (tx) => {
    const uploadId = newId();
    const statementId = newId();
    const lineId = newId();
    await tx.insert(schema.statementUpload).values({ id: uploadId, firmId, spId, fileName: 'f.pdf', storageKey: `k-${uploadId}`, sizeBytes: 1, status: 'COMPLETED' });
    await tx.insert(schema.statement).values({
      id: statementId, firmId, spId, uploadId, fileName: 'f.pdf', accountNumber: '5550000012', statementNumber: '1', periodFrom: opts.postedAt, periodTo: opts.postedAt,
      currency: 'BAM', openingBalance: '0.00', closingBalance: '0.00', totalIn: '0.00', totalOut: '0.00',
    });
    await tx.insert(schema.statementLine).values({
      id: lineId, firmId, spId, statementId, rowIndex: 1, postedAt: opts.postedAt, direction: opts.direction,
      amount: opts.direction === 'IN' ? opts.amount : `-${opts.amount}`, currency: 'BAM', description: opts.description ?? 'Uplata', counterpartyName: 'Partner', counterpartyAccount: opts.counterpartyAccount ?? null, fingerprint: `fp-${lineId}`,
    });
    return lineId;
  });
}
