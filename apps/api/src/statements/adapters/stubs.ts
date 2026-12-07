import type { Tx } from '@sp/db';
import type { InvoiceReadPort, OpenInvoice, UploadScanner } from '../ports';

/**
 * Stand-in for the invoices slice (another session owns it): returns the open invoices a test or a demo registered
 * and nothing otherwise. The real adapter reads the `invoice` table through that slice's repository.
 */
export class StubInvoiceRead implements InvoiceReadPort {
  private readonly bySp = new Map<string, OpenInvoice[]>();
  set(spId: string, invoices: OpenInvoice[]): void { this.bySp.set(spId, invoices); }
  clear(): void { this.bySp.clear(); }
  async openInvoices(_tx: Tx, spId: string): Promise<OpenInvoice[]> { return this.bySp.get(spId) ?? []; }
}

export class NoopUploadScanner implements UploadScanner {
  async scan(): Promise<'CLEAN'> { return 'CLEAN'; }
}
