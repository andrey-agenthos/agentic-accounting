import type { MatchInvoice } from '@sp/domain';
import type { LineRow } from '../statements/statements.repository';
import type { AiInvoice, AiLine, AiRequest } from './ports';

/** Account numbers, IBANs and personal ids (JMBG, 13 digits) never leave the system, even inside free text (business 12.4.6, AC-12.4.5). */
const IBAN = /\b[A-Za-z]{2}\d{2}[A-Za-z0-9 ]{10,30}\b/g;
const LONG_DIGITS = /\d[\d\s./-]{7,}\d/g;
export const redact = (text: string): string =>
  text.replace(IBAN, '[…]').replace(LONG_DIGITS, (m) => (m.replace(/\D/g, '').length >= 9 ? '[…]' : m)).slice(0, 400);

const line = (l: LineRow): AiLine => ({
  id: l.id, date: l.postedAt, direction: l.direction as 'IN' | 'OUT', amount: l.amount, currency: l.currency.trim(),
  counterparty_name: redact(l.counterpartyName), description: redact(l.description), reference: redact(l.reference ?? ''),
});
const invoice = (i: MatchInvoice): AiInvoice => ({
  id: i.id, number: i.number, customer_name: i.customerName, open_amount: i.openAmount, currency: i.currency, issue_date: i.issueDate ?? null,
});

/** The whole request for one statement's unresolved lines; this is the only place that decides what the AI may see. */
export function buildAiPayload(lines: readonly LineRow[], invoices: readonly MatchInvoice[], customers: readonly { id: string; name: string }[], classes: readonly string[]): AiRequest {
  return { lines: lines.map(line), invoices: invoices.map(invoice), customers: customers.map((c) => ({ id: c.id, name: c.name })), classes: [...classes] };
}
