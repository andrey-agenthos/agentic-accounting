import type { InvoiceDetail, InvoiceForm, InvoiceInput } from '@sp/contracts';
import { parseMoneyInput } from '@sp/domain';

const dot = (v: string) => v.trim().replace(',', '.');

export const emptyInvoiceForm = (today: string, due: string): InvoiceForm => ({
  type: 'INVOICE', number: '', customer_id: '', issued_at: today, due_at: due, currency: 'BAM', note: '', language: 'ba', template: '', payment_account_id: '', fiscal_receipt_number: '',
  lines: [{ description: '', qty: '1', unit: '', unit_price: '' }],
});

/** Form strings (BiH decimal comma allowed) to the API's normalised decimals. */
export function formToInput(form: InvoiceForm, issue: boolean): InvoiceInput {
  return {
    type: form.type ?? 'INVOICE',
    customer_id: form.customer_id,
    ...(form.number?.trim() ? { number: form.number.trim() } : {}),
    issued_at: form.issued_at,
    due_at: form.due_at,
    ...(form.currency ? { currency: form.currency } : {}),
    ...(form.language ? { language: form.language } : {}),
    template: form.template ? form.template : null,
    payment_account_id: form.payment_account_id ? form.payment_account_id : null,
    ...(form.note?.trim() ? { notes: form.note.trim() } : {}),
    ...(form.fiscal_receipt_number?.trim() ? { fiscal_receipt_number: form.fiscal_receipt_number.trim() } : {}),
    lines: form.lines.map((l) => ({
      description: l.description, quantity: dot(l.qty), ...(l.unit?.trim() ? { unit: l.unit.trim() } : {}), unit_price: parseMoneyInput(l.unit_price) ?? '0.00',
      ...(l.vat === '0' ? { vat_rate: '0', ...(l.vat_exempt_reason ? { vat_exempt_reason: l.vat_exempt_reason } : {}) } : {}),
    })),
    issue,
  };
}

export const detailToForm = (d: InvoiceDetail): InvoiceForm => ({
  type: d.type === 'PROFORMA' ? 'PROFORMA' : 'INVOICE',
  number: d.number ?? '',
  customer_id: d.customer_id,
  issued_at: d.issued_at,
  due_at: d.due_at,
  currency: d.currency,
  note: d.notes ?? '',
  language: d.language,
  template: d.template ?? '',
  payment_account_id: d.payment_account_id ?? '',
  fiscal_receipt_number: d.fiscal_receipt_number ?? '',
  lines: d.lines.map((l) => ({
    description: l.description, qty: l.quantity, unit: l.unit ?? '', unit_price: l.unit_price,
    ...(l.vat_rate !== null && Number(l.vat_rate) === 0 ? { vat: '0' as const, vat_exempt_reason: l.vat_exempt_reason ?? '' } : {}),
  })),
});
