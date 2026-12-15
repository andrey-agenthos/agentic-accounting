import { formatDecimal } from '@sp/domain';
import { translate, type MessageKey } from '@sp/messages';

/** Everything the PDF prints, as plain data: the renderer takes no decision from anything else (business 17.2.3). */
export type PdfData = {
  kind: 'INVOICE' | 'PROFORMA' | 'CREDIT_NOTE';
  number: string | null;
  language: 'ba' | 'en';
  /** Number and date style come from the customer, not the UI (business 17.2.3, Q-DS-02). */
  numberFormat: 'BA' | 'EN';
  issueDate: string;
  dueDate: string;
  placeOfIssue: string | null;
  currency: string;
  total: string;
  totalBam: string | null;
  showBamEquivalent: boolean;
  lines: {
    description: string; quantity: string; unit: string | null; unitPrice: string; amount: string;
    /** PDV rate in percent of an SP in PDV, and the printed exemption reason of a 0 % line (business 26.5.2). */
    vatRate?: string | null; vatExemptReason?: string | null;
  }[];
  notes: string | null;
  fiscalReceiptNumber: string | null;
  issuer: { name: string; address: string | null; city: string | null; postalCode: string | null; jib: string | null; activityCode: string | null; email: string | null; phone: string | null };
  customer: { name: string; address: string | null; city: string | null; postalCode: string | null; country: string; taxId: string | null; pdvNumber: string | null };
  account: {
    kind: 'DOMESTIC' | 'FOREIGN'; bankName: string | null; bankAddress: string | null; accountNumber: string | null; iban: string | null; swift: string | null;
    intermediaryBankName: string | null; intermediarySwift: string | null; currency: string;
  } | null;
  showPaymentReference: boolean;
  nonVatNote: string | null;
  /** An SP in PDV (business 26.5.2): the issuer's PDV number and the base / PDV lines above the total; no non-VAT note. */
  vat?: { net: string; vat: string; rate: string; issuerPdvNumber: string | null } | null;
  validWithoutStamp: boolean;
  footer: string | null;
  logo: string | null;
  template: 'classic' | 'modern';
  accent: string;
  /** Credit notes: the invoice they correct, and what goes back to the customer. */
  creditOf: { number: string; date: string } | null;
  refundDue: string | null;
};

export const DEFAULT_ACCENT = '#1f4e8c';
export const ACCENT_PRESETS = ['#1f4e8c', '#0f766e', '#15803d', '#b45309', '#b91c1c', '#7c3aed', '#be185d', '#374151'] as const;

type Label = MessageKey;
const L = (language: 'ba' | 'en') => (key: Label, params?: Record<string, string | number>) => translate(language, key, params);

/** `1.234,56` for BA, `1,234.56` for EN. The minus sign stays U+2212. */
export function number2(value: string, fmt: 'BA' | 'EN', decimals = 2): string {
  const d = formatDecimal(value, decimals);
  return fmt === 'BA' ? d : d.replace(/[.,]/g, (c) => (c === '.' ? ',' : '.'));
}
export function money(value: string, currency: string, fmt: 'BA' | 'EN'): string {
  return `${number2(value, fmt)} ${currency === 'BAM' && fmt === 'BA' ? 'KM' : currency}`;
}
export function dateText(iso: string, fmt: 'BA' | 'EN'): string {
  const [y, m, d] = iso.split('-');
  return fmt === 'BA' ? `${d}.${m}.${y}` : `${y}-${m}-${d}`;
}
const trimQty = (q: string): string => {
  const [, frac = ''] = q.split('.');
  const kept = frac.replace(/0+$/, '');
  return kept;
};

export type PdfModel = {
  title: string;
  numberLine: string;
  accent: string;
  template: 'classic' | 'modern';
  logo: string | null;
  issuer: string[];
  customerHeading: string;
  customer: string[];
  facts: { label: string; value: string }[];
  columns: { pos: string; description: string; qty: string; unit: string; price: string; amount: string; vat?: string };
  rows: { pos: string; description: string; qty: string; unit: string; price: string; amount: string; vat?: string }[];
  totals: { label: string; value: string; strong?: boolean }[];
  paymentHeading: string;
  payment: { label: string; value: string }[];
  notes: { heading: string; text: string } | null;
  tail: string[];
  footer: string | null;
  pageLabel: (page: number, pages: number) => string;
  fileName: string;
};

/** Sum of two money strings in whole cents. */
const addCents = (a: string, b: string): string => ((Math.round(Number(a) * 100) + Math.round(Number(b) * 100)) / 100).toFixed(2);

const clean = (v: string): string => v.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

/** The labelled, formatted document the renderer draws. The same model feeds preview, download and the email attachment. */
export function buildModel(d: PdfData): PdfModel {
  const t = L(d.language);
  const f = d.numberFormat;
  const titleKey: Label = d.kind === 'INVOICE' ? 'invoice_pdf.title_invoice' : d.kind === 'PROFORMA' ? 'invoice_pdf.title_proforma' : 'invoice_pdf.title_credit_note';
  const addressLine = (a: { address: string | null; postalCode: string | null; city: string | null }) => [a.address, [a.postalCode, a.city].filter(Boolean).join(' ')].filter(Boolean) as string[];
  const issuer = [
    d.issuer.name,
    ...addressLine(d.issuer),
    ...(d.issuer.jib ? [`${t('invoice_pdf.jib')}: ${d.issuer.jib}`] : []),
    ...(d.vat?.issuerPdvNumber ? [`${t('invoice_pdf.pdv_no')}: ${d.vat.issuerPdvNumber}`] : []),
    ...(d.issuer.activityCode ? [`${t('invoice_pdf.activity')}: ${d.issuer.activityCode}`] : []),
    ...(d.issuer.email ? [d.issuer.email] : []),
    ...(d.issuer.phone ? [d.issuer.phone] : []),
  ];
  const customer = [
    d.customer.name,
    ...addressLine(d.customer),
    ...(d.customer.country && d.customer.country !== 'BA' ? [d.customer.country] : []),
    ...(d.customer.taxId ? [`${t('invoice_pdf.tax_id')}: ${d.customer.taxId}`] : []),
    ...(d.customer.pdvNumber ? [`${t('invoice_pdf.pdv_no')}: ${d.customer.pdvNumber}`] : []),
  ];
  const facts = [
    { label: t('invoice_pdf.issue_date'), value: dateText(d.issueDate, f) },
    ...(d.kind === 'CREDIT_NOTE' ? [] : [{ label: t('invoice_pdf.due_date'), value: dateText(d.dueDate, f) }]),
    ...(d.placeOfIssue ? [{ label: t('invoice_pdf.place'), value: d.placeOfIssue }] : []),
    ...(d.fiscalReceiptNumber ? [{ label: t('invoice_pdf.fiscal'), value: d.fiscalReceiptNumber }] : []),
  ];
  const rows = d.lines.map((l, i) => ({
    pos: String(i + 1),
    description: l.description,
    qty: number2(l.quantity, f, trimQty(l.quantity).length),
    unit: l.unit ?? '',
    price: number2(l.unitPrice, f),
    amount: number2(l.amount, f),
    ...(d.vat ? { vat: `${String(Number(l.vatRate ?? d.vat.rate)).replace('.', f === 'BA' ? ',' : '.')} %` } : {}),
  }));
  // PDV per rate: one base and PDV line for a single rate (the usual case), a base per rate when 0 % lines are mixed in.
  const byRate = new Map<number, string>();
  if (d.vat) for (const l of d.lines) byRate.set(Number(l.vatRate ?? d.vat.rate), addCents(byRate.get(Number(l.vatRate ?? d.vat.rate)) ?? '0.00', l.amount));
  const rates = [...byRate.keys()].sort((a, b) => b - a);
  const totals: PdfModel['totals'] = [
    ...(d.vat && rates.length <= 1 ? [
      { label: t('invoice_pdf.vat_base'), value: money(d.vat.net, d.currency, f) },
      { label: t('invoice_pdf.vat_amount', { rate: String(rates[0] ?? Number(d.vat.rate)) }), value: money(d.vat.vat, d.currency, f) },
    ] : []),
    ...(d.vat && rates.length > 1 ? [
      ...rates.map((r) => ({ label: t('invoice_pdf.vat_base_rate', { rate: String(r) }), value: money(byRate.get(r)!, d.currency, f) })),
      { label: t('invoice_pdf.vat_amount', { rate: String(rates[0]) }), value: money(d.vat.vat, d.currency, f) },
    ] : []),
    { label: t(d.vat ? 'invoice_pdf.total_due' : 'invoice_pdf.total'), value: money(d.total, d.currency, f), strong: true },
  ];
  if (d.showBamEquivalent && d.currency !== 'BAM' && d.totalBam) totals.push({ label: t('invoice_pdf.total_bam'), value: `≈ ${money(d.totalBam, 'BAM', f)}` });
  if (d.refundDue && Number(d.refundDue) > 0) totals.push({ label: t('invoice_pdf.refund_due', { amount: money(d.refundDue, d.currency, f) }), value: '' });

  const payment: PdfModel['payment'] = [];
  if (d.kind !== 'CREDIT_NOTE' && d.account) {
    // Business 17.2: domestic → account number and bank; foreign → IBAN, SWIFT, bank and its address, intermediary bank.
    const a = d.account;
    const push = (label: Parameters<typeof t>[0], value: string | null) => { if (value) payment.push({ label: t(label), value }); };
    if (a.kind === 'DOMESTIC') {
      push('invoice_pdf.account', a.accountNumber);
      push('invoice_pdf.bank', a.bankName);
    } else {
      push('invoice_pdf.iban', a.iban ?? a.accountNumber);
      push('invoice_pdf.swift', a.swift);
      push('invoice_pdf.bank', a.bankName);
      push('invoice_pdf.bank_address', a.bankAddress);
      push('invoice_pdf.intermediary', a.intermediaryBankName);
      push('invoice_pdf.intermediary_swift', a.intermediarySwift);
    }
    if (d.showPaymentReference && d.number) payment.push({ label: t('invoice_pdf.reference'), value: d.number });
  }
  const tail = [
    ...(d.creditOf ? [t('invoice_pdf.credit_ref', { number: d.creditOf.number, date: dateText(d.creditOf.date, f) })] : []),
    ...(d.nonVatNote !== null && !d.vat ? [d.nonVatNote.replaceAll('{business}', d.issuer.name)] : []),
    ...(d.vat ? [...new Set(d.lines.filter((l) => Number(l.vatRate ?? d.vat!.rate) === 0 && l.vatExemptReason).map((l) => l.vatExemptReason!))]
      .map((reason) => t('invoice_pdf.vat_exempt_note', { reason })) : []),
    ...(d.validWithoutStamp ? [t(d.kind === 'CREDIT_NOTE' ? 'invoice_pdf.valid_without_stamp_credit' : 'invoice_pdf.valid_without_stamp')] : []),
  ];
  const prefix = d.kind === 'INVOICE' ? 'Faktura' : d.kind === 'PROFORMA' ? 'Predracun' : 'Knjizno-odobrenje';
  return {
    title: t(titleKey),
    numberLine: d.number ?? '',
    accent: d.accent,
    template: d.template,
    logo: d.logo,
    issuer,
    customerHeading: t('invoice_pdf.customer'),
    customer,
    facts,
    columns: { pos: t('invoice_pdf.col_pos'), description: t('invoice_pdf.col_description'), qty: t('invoice_pdf.col_qty'), unit: t('invoice_pdf.col_unit'), price: t('invoice_pdf.col_price'), amount: t('invoice_pdf.col_amount'), ...(d.vat ? { vat: t('invoice_pdf.col_vat') } : {}) },
    rows,
    totals,
    paymentHeading: t('invoice_pdf.payment'),
    payment,
    notes: d.notes ? { heading: t('invoice_pdf.notes'), text: d.notes } : null,
    tail,
    footer: d.footer,
    pageLabel: (page, pages) => t('invoice_pdf.page', { page, pages }),
    fileName: `${prefix}-${clean(d.number ?? 'nacrt')}-${clean(d.customer.name)}.pdf`,
  };
}
