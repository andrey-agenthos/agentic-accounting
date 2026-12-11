import Decimal from 'decimal.js';
import { money, type MoneyString } from './money';

/**
 * Pure rules of the bigger-SP books and PDV (business 26). Everything is decimal; nothing here reads config or the
 * database, so each rule is unit-tested with the worked examples of the spec.
 */

/* ---------------- PDV (26.5.5) ---------------- */

export type VatMonthInput = {
  /** Σ PDV of invoices (and credit notes, negative) issued in the month, in BAM. */
  output: MoneyString;
  /** Σ deductible PDV of supplier invoices received in the month, in BAM. */
  input: MoneyString;
  /** Signed correction typed by the accountant for the month. */
  adjustment: MoneyString;
  /** Credit carried from the previous month (≥ 0). */
  creditIn: MoneyString;
};
export type VatMonthResult = { net: MoneyString; due: MoneyString; creditOut: MoneyString };

/** One month of PDV: a positive net is owed; a negative one is carried to the next month as a credit. */
export function calcVatMonth(i: VatMonthInput): VatMonthResult {
  const net = new Decimal(i.output).minus(i.input).plus(i.adjustment).minus(i.creditIn);
  return net.gt(0)
    ? { net: money(net), due: money(net), creditOut: '0.00' }
    : { net: money(net), due: '0.00', creditOut: money(net.negated()) };
}

/** A run of months: each month's credit flows into the next (January starts from `creditIn`). */
export function calcVatMonths(months: readonly Omit<VatMonthInput, 'creditIn'>[], creditIn: MoneyString = '0.00'): VatMonthResult[] {
  let credit = creditIn;
  return months.map((m) => {
    const r = calcVatMonth({ ...m, creditIn: credit });
    credit = r.creditOut;
    return r;
  });
}

/* ---------------- PDV split of collected payments (26.5.4) ---------------- */

/**
 * The PDV part of one payment of an invoice: in proportion to the invoice, and the payment that settles the invoice
 * takes the rounding difference so the invoice's entries add up to its PDV exactly.
 */
export function vatShareOfPayment(p: { invoiceTotal: MoneyString; invoiceVat: MoneyString; paid: MoneyString; vatAlreadyBooked: MoneyString; settles: boolean }): MoneyString {
  if (new Decimal(p.invoiceVat).isZero() || new Decimal(p.invoiceTotal).isZero()) return '0.00';
  if (p.settles) return money(new Decimal(p.invoiceVat).minus(p.vatAlreadyBooked));
  return money(new Decimal(p.paid).times(p.invoiceVat).dividedBy(p.invoiceTotal));
}

/* ---------------- Knjiga rashoda columns (26.6) ---------------- */

/** Form columns 5-12 of the expense book. */
export const KR_COLUMNS = ['GOODS', 'MATERIAL', 'PERSONAL', 'PRODUCTION_SERVICES', 'OTHER', 'FINANCIAL', 'DEPRECIATION', 'INVENTORY_SHORTAGE'] as const;
export type KrColumn = (typeof KR_COLUMNS)[number];
/** The printed number of each column on the official form. */
export const KR_COLUMN_NUMBER: Record<KrColumn, number> = {
  GOODS: 5, MATERIAL: 6, PERSONAL: 7, PRODUCTION_SERVICES: 8, OTHER: 9, FINANCIAL: 10, DEPRECIATION: 11, INVENTORY_SHORTAGE: 12,
};

export type KrRowInput = {
  /** The expense in BAM, input PDV included. */
  amount: MoneyString;
  /** Deductible input PDV inside `amount` (0 for an SP not in PDV). */
  vat: MoneyString;
  /** 0..1; null = fully recognized. */
  deductibleShare: string | null;
};
export type KrRow = { base: MoneyString; vat: MoneyString; recognized: MoneyString; notRecognized: MoneyString };

/** Column split of one expense: the base goes to its column, PDV to 13, and the base splits into 14 and 15. */
export function krSplit(i: KrRowInput): KrRow {
  const base = new Decimal(i.amount).minus(i.vat);
  const recognized = money(base.times(i.deductibleShare ?? 1));
  return { base: money(base), vat: money(i.vat), recognized, notRecognized: money(base.minus(recognized)) };
}

/* ---------------- Depreciation (26.8) ---------------- */

export type DepreciationInput = {
  acquisitionValue: MoneyString;
  /** Depreciation already booked before `year` (opening + earlier years). */
  accumulated: MoneyString;
  /** Yearly rate in percent, e.g. "20". */
  ratePercent: string;
  /** ISO date. */
  acquiredOn: string;
  /** ISO date, or null while the asset is in use. */
  disposedOn: string | null;
  year: number;
};

/** Months of `year` that carry depreciation: from the month after acquisition (or January) to December or the disposal month. */
export function depreciationMonths(i: Pick<DepreciationInput, 'acquiredOn' | 'disposedOn' | 'year'>): number {
  const [ay, am] = i.acquiredOn.split('-').map(Number) as [number, number];
  const first = ay < i.year ? 1 : ay === i.year ? am + 1 : 13;
  let last = 12;
  if (i.disposedOn) {
    const [dy, dm] = i.disposedOn.split('-').map(Number) as [number, number];
    if (dy < i.year) return 0;
    if (dy === i.year) last = dm;
  }
  return Math.max(0, last - first + 1);
}

/** Straight line on the acquisition value, pro rata by months, never below a written-down value of zero. */
export function yearlyDepreciation(i: DepreciationInput): MoneyString {
  const months = depreciationMonths(i);
  const full = new Decimal(i.acquisitionValue).times(i.ratePercent).dividedBy(100).times(months).dividedBy(12);
  const left = Decimal.max(0, new Decimal(i.acquisitionValue).minus(i.accumulated));
  return money(Decimal.min(full, left));
}

/** Sale value − written-down value: positive is a capital gain, negative a loss (KSS column 13). */
export const capitalGain = (saleValue: MoneyString, writtenDown: MoneyString): MoneyString => money(new Decimal(saleValue).minus(writtenDown));
