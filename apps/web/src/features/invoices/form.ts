import type { InvoiceDetail, InvoiceForm, InvoiceInput } from '@sp/contracts';
import { parseMoneyInput } from '@sp/domain';

const dot = (v: string) => v.trim().replace(',', '.');

export const emptyInvoiceForm = (today: string, due: string): InvoiceForm => ({
  customer_id: '', issued_at: today, due_at: due, note: '', currency: 'BAM', lines: [{ description: '', qty: '1', unit_price: '' }],
});

/** Form strings (BiH decimal comma allowed) to the API's normalised decimals. */
export function formToInput(form: InvoiceForm, issue: boolean): InvoiceInput {
  return {
    type: 'INVOICE',
    customer_id: form.customer_id,
    issued_at: form.issued_at,
    due_at: form.due_at,
    ...(form.currency ? { currency: form.currency } : {}),
    ...(form.note?.trim() ? { notes: form.note.trim() } : {}),
    lines: form.lines.map((l) => ({ description: l.description, quantity: dot(l.qty), unit_price: parseMoneyInput(l.unit_price) ?? '0.00' })),
    issue,
  };
}

export const detailToForm = (d: InvoiceDetail): InvoiceForm => ({
  customer_id: d.customer_id,
  issued_at: d.issued_at,
  due_at: d.due_at,
  currency: d.currency,
  note: d.notes ?? '',
  lines: d.lines.map((l) => ({ description: l.description, qty: l.quantity, unit_price: l.unit_price })),
});
