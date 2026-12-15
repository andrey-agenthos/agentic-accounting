import Decimal from 'decimal.js';
import { formatMonth } from '../format';
import { addMoney, money, subMoney, type MoneyString } from '../money';

/**
 * Pure builders behind the official forms 1002 and 1007 and the payment slips (business 10). All money is a decimal
 * string; sums use decimal.js, never JS numbers. Layout lives in the API forms module; this file has no layout.
 */

export type Dl6Amounts = { hours: number; base: MoneyString; pio: MoneyString; zo: MoneyString; dz: MoneyString; zn: MoneyString; total: MoneyString };

/** Sum of the DL6 rows (the "Suma iznosa sa DL6" line of page 2). Hours are summed as integers. */
export function sumDl6(rows: readonly Dl6Amounts[]): Dl6Amounts {
  const sum = (pick: (r: Dl6Amounts) => MoneyString): MoneyString => addMoney(...rows.map(pick));
  return {
    hours: rows.reduce((acc, r) => acc + r.hours, 0),
    base: sum((r) => r.base), pio: sum((r) => r.pio), zo: sum((r) => r.zo), dz: sum((r) => r.dz), zn: sum((r) => r.zn), total: sum((r) => r.total),
  };
}

/** Rows 9 and 10 of page 1 (the totals of the DL6 sheet): gross = base, tax base = max(0, gross - contributions), tax 0, net = tax base. */
export type Form1002PageOneTotals = {
  gross: MoneyString; pio: MoneyString; zo: MoneyString; dz: MoneyString; zn: MoneyString; contributions: MoneyString;
  deductionPersonal: MoneyString; deductionCard: MoneyString; taxBase: MoneyString; incomeTax: MoneyString; net: MoneyString; nonTaxable: MoneyString;
};
export function form1002PageOneTotals(dl6: Dl6Amounts): Form1002PageOneTotals {
  const taxBase = Decimal.max(0, new Decimal(dl6.base).minus(dl6.total));
  return {
    gross: dl6.base, pio: dl6.pio, zo: dl6.zo, dz: dl6.dz, zn: dl6.zn, contributions: dl6.total,
    deductionPersonal: '0.00', deductionCard: '0.00', taxBase: money(taxBase), incomeTax: '0.00', net: money(taxBase), nonTaxable: '0.00',
  };
}

/** The revenue code as printed on form 1002 section 11: ten digits ("0000712199"). */
export const vpCode10 = (code: string): string => code.replace(/\D/g, '').padStart(10, '0');

/** `YYYY-MM-DD` to the digit groups of the forms: day, month, two-digit year. */
export const dateParts = (iso: string): { dd: string; mm: string; yy: string; yyyy: string } => ({ dd: iso.slice(8, 10), mm: iso.slice(5, 7), yy: iso.slice(2, 4), yyyy: iso.slice(0, 4) });

/** Form 1007 section 2 (business 10.2): row 1 income, row 2 stored tax, row 3 control tax, row 4 = row 2 - row 3. */
export type Form1007Section2 = { row1: MoneyString; row2: MoneyString; row3: MoneyString; row4: MoneyString };
export function form1007Section2(income: MoneyString, tax: MoneyString, controlTax: MoneyString = '0.00'): Form1007Section2 {
  return { row1: money(income), row2: money(tax), row3: money(controlTax), row4: subMoney(tax, controlTax) };
}

/* ---------------- payment slips (uplatnice) ---------------- */

export type SlipKind = 'CONTRIBUTIONS' | 'INCOME_TAX' | 'VAT';

export type SlipConfig = {
  recipientName: string;
  budgetOrg: string;
  reference: string;
  /** Templates with `{month}` and `{year}` (business 02.6). */
  purposeContributions: string;
  purposeIncomeTax: string;
  /** `bih.pdv.slip.purpose` (business 26.5.1); only the PDV slip reads it. */
  purposeVat?: string;
};

export type SlipInput = {
  kind: SlipKind;
  payerName: string;
  payerStreet: string;
  payerPhone: string;
  /** Digits of the treasury account; sixteen. A slip is never built without one (AC-10.4). */
  recipientAccount: string;
  amount: MoneyString;
  payerId: string;
  revenueCode: string;
  municipality: string;
  periodFrom: string;
  periodTo: string;
  periodYear: number;
  periodMonth: number;
  /** Blank on emailed slips (business 02.6.2). */
  paymentDate: string | null;
  config: SlipConfig;
};

/** One slip = one payment (business 02.6.2). Dates are ISO; the layout cuts them into `dd/mm/yy` boxes. */
export type Slip = {
  kind: SlipKind;
  title: string;
  payer: string;
  purpose: string;
  recipient: string;
  recipientAccount: string;
  amount: MoneyString;
  payerId: string;
  revenueCode: string;
  municipality: string;
  budgetOrg: string;
  reference: string;
  periodFrom: string;
  periodTo: string;
  paymentDate: string | null;
};

export class SlipAccountMissingError extends Error {
  constructor() {
    super('SLIP_ACCOUNT_MISSING');
  }
}

export const SLIP_TITLE: Record<SlipKind, string> = { CONTRIBUTIONS: 'Uplata doprinosa', INCOME_TAX: 'Uplata poreza', VAT: 'Uplata PDV-a' };

const fillTemplate = (tpl: string, year: number, month: number): string => {
  const monthName = formatMonth(year, month, 'ba').split(' ')[0]!.toLowerCase();
  return tpl.replaceAll('{month}', monthName).replaceAll('{year}', String(year));
};

export function buildSlip(i: SlipInput): Slip {
  const account = i.recipientAccount.replace(/\D/g, '');
  if (account.length !== 16) throw new SlipAccountMissingError();
  const tpl = i.kind === 'CONTRIBUTIONS' ? i.config.purposeContributions : i.kind === 'VAT' ? (i.config.purposeVat ?? '') : i.config.purposeIncomeTax;
  return {
    kind: i.kind,
    title: SLIP_TITLE[i.kind],
    payer: [i.payerName, i.payerStreet, i.payerPhone].filter(Boolean).join(', '),
    purpose: fillTemplate(tpl, i.periodYear, i.periodMonth),
    recipient: i.config.recipientName,
    recipientAccount: account,
    amount: money(i.amount),
    payerId: i.payerId.replace(/\D/g, '').slice(0, 13),
    revenueCode: i.revenueCode.replace(/\D/g, ''),
    municipality: i.municipality,
    budgetOrg: i.config.budgetOrg,
    reference: i.config.reference,
    periodFrom: i.periodFrom,
    periodTo: i.periodTo,
    paymentDate: i.paymentDate,
  };
}

/* ---------------- PDV payment (business 26.5.1) ---------------- */

/** What the SP needs to pay a month's PDV to the UIO: the slip fields and the email's payment block. */
export type VatPayment = {
  recipient: string;
  /** Sixteen digits. */
  account: string;
  revenueCode: string;
  reference: string;
  purpose: string;
  amount: MoneyString;
};

/**
 * The PDV payment of a month from `bih.pdv.slip.*`, or the slip fields that are still missing. The UIO account and the
 * revenue code are not seeded until the accountant confirms them (Q-BK-09): without them there is no slip and no
 * payment block (the 02.6.1 "missing account" rule), never an invented number.
 */
export function vatPayment(cfg: { get<T>(key: string): T }, i: { year: number; month: number; amount: MoneyString; pdvNumber: string | null }):
  { payment: VatPayment; missing: [] } | { payment: null; missing: string[] } {
  const account = String(cfg.get<string>('bih.pdv.slip.account') ?? '').replace(/\D/g, '');
  const revenueCode = String(cfg.get<string>('bih.pdv.slip.revenue_code') ?? '').replace(/\D/g, '');
  const pdvNumber = (i.pdvNumber ?? '').replace(/\D/g, '');
  const reference = cfg.get<string>('bih.pdv.slip.reference').replaceAll('{pdv_number}', pdvNumber);
  const missing = [
    ...(account.length === 16 ? [] : ['pdv_account']),
    ...(revenueCode ? [] : ['pdv_revenue_code']),
    ...(reference.trim() ? [] : ['pdv_number']),
  ];
  if (missing.length > 0) return { payment: null, missing };
  return {
    payment: {
      recipient: cfg.get<string>('bih.pdv.slip.recipient_name'), account, revenueCode, reference,
      purpose: fillTemplate(cfg.get<string>('bih.pdv.slip.purpose'), i.year, i.month), amount: money(i.amount),
    },
    missing: [],
  };
}
