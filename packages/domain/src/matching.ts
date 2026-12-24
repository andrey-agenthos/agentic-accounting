import Decimal from 'decimal.js';
import { normalizeName } from './text';
import { readLineFacts, readPublicRevenue, showPeriod, type ExpectedKind, type ExpectedPayment, type ObligationAllocation, type PaymentFacts } from './public-revenue';

/**
 * Pure deterministic scorer of the matching engine (tech spec 05 §5.5, business 12.1 to 12.4): the line, its
 * candidates and the rules go in; a resolution proposal with a confidence band and evidence comes out. No I/O.
 * This first version covers what the statements slice can decide without the invoices, obligations and income-book
 * slices: own transfers, learned SP rules, invoice and customer matching of inflows, bank fees.
 */

export type MatchDirection = 'IN' | 'OUT';
export type MatchBand = 'CERTAIN' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
export type LineClass =
  | 'CUSTOMER_PAYMENT' | 'INCOME_NO_INVOICE' | 'OWN_TRANSFER_IN'
  | 'EXPENSE' | 'BANK_FEE' | 'OWN_TRANSFER_OUT' | 'REFUND_OUT' | 'IGNORE'
  /** A payment of an obligation (business 12.3.2): set by the deterministic public revenue reading only, never by a rule or the AI. */
  | 'CONTRIBUTION_PAYMENT' | 'INCOME_TAX_PAYMENT';
export const OBLIGATION_CLASSES: readonly LineClass[] = ['CONTRIBUTION_PAYMENT', 'INCOME_TAX_PAYMENT'];
export const obligationClassOf = (kind: ExpectedKind): LineClass => (kind === 'CONTRIBUTIONS' ? 'CONTRIBUTION_PAYMENT' : 'INCOME_TAX_PAYMENT');
export const LINE_CLASSES: readonly LineClass[] = [
  'CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'OWN_TRANSFER_IN', 'EXPENSE', 'BANK_FEE', 'OWN_TRANSFER_OUT', 'IGNORE',
];
/** `REFUND_OUT` is decided by a human only (it needs a credit note): the engine and the AI never assign it (business 17.2.5a). */

/** Config seeds (business 12.1.5); they become `matching.*` settings when the settings slice exists. */
export const MATCHING_CONFIG = {
  ambiguityFloor: 60, bandHigh: 85, bandMedium: 60, nameKeyTokens: 4,
  /** A manual expense this close to a bank outflow of the same amount may be the same one (12.3.4). */
  duplicateWindowDays: 42,
  /** Invoices issued later than this many days after the payment are not candidates (12.2.1). */
  issueToleranceDays: 7,
  /** Fixed EUR/BAM peg (12.2.2). */
  pegEurBam: '1.95583',
  /** Exact in a converted currency means within one pfenning (12.2.2). */
  pegTolerance: '0.01',
  /** A difference up to this share of the open balance may be closed as a bank or FX difference (12.2.5). */
  writeOffMaxPct: 0.03,
  comboMaxInvoices: 6,
  comboMaxItems: 16,
  /** Rule amount band: observed min/max widened by this share, active after `bandMinUses` uses (12.4.1). */
  bandWiden: 0.3,
  bandMinUses: 3,
  aiMaxScore: 84,
  aiBoost: 10,
} as const;

export type MatchLine = {
  direction: MatchDirection;
  /** Signed decimal string. */
  amount: string;
  currency: string;
  description: string;
  counterpartyName: string;
  counterpartyAccount: string | null;
  reference: string | null;
  fee: string | null;
  /** Bank date, `YYYY-MM-DD`; enables the invoice issue-date exclusion. */
  postedAt?: string | undefined;
  /** Revenue code and tax period, when a parser delivered them; otherwise read from the text (business 12.3.2). */
  facts?: PaymentFacts | null | undefined;
};
export type MatchInvoice = {
  id: string; number: string; customerId: string; customerName: string; openAmount: string; currency: string;
  issueDate?: string | undefined;
};
export type MatchCustomer = { id: string; name: string };
export type MatchRuleInput = {
  id: string;
  direction: MatchDirection;
  keyType: 'ACCOUNT' | 'NAME_KEY';
  key: string;
  outcomeClass: LineClass;
  customerId: string | null;
  /** For the outcome `EXPENSE`: the category (uuid or system code) it is filed under (12.4.1). */
  categoryId?: string | null | undefined;
  status: 'TRUSTED' | 'SUGGEST' | 'DISABLED';
  /** A payer mapped to several customers: not evidence (12.4.3). */
  shared?: boolean | undefined;
  /** Widened amount band (12.4.1); absent until the rule was used enough times. */
  band?: { min: string; max: string } | null | undefined;
  /** The rule's target (customer or category) was deleted or archived (12.4.5). */
  targetMissing?: boolean | undefined;
};
export type MatchContext = {
  invoices: readonly MatchInvoice[];
  customers: readonly MatchCustomer[];
  rules: readonly MatchRuleInput[];
  /** Normalized account numbers of the SP's own accounts. */
  ownAccounts: ReadonlySet<string>;
  /** Name keys of the SP's own banks: a fee line from them is OUT-C7. */
  ownBankKeys?: ReadonlySet<string> | undefined;
  /** Open obligations as expected payments (business 12.3.2); absent means no public revenue matching. */
  expected?: readonly ExpectedPayment[] | undefined;
  /** Normalized treasury accounts (the SP's public revenue account). */
  treasuryAccounts?: ReadonlySet<string> | undefined;
};

export type EvidenceCode =
  | 'OWN_ACCOUNT' | 'RULE_ACCOUNT' | 'RULE_NAME' | 'RULE_SUGGEST' | 'INVOICE_NUMBER_IN_TEXT' | 'AMOUNT_EQUALS_INVOICE'
  | 'PAYER_IS_CUSTOMER' | 'CUSTOMER_NAME_MATCH' | 'BANK_FEE_TEXT' | 'BANK_FEE_FIELD' | 'NO_CANDIDATE'
  | 'AMOUNT_PEG' | 'AMOUNT_LESS_THAN_OPEN' | 'AMOUNT_MORE_THAN_OPEN' | 'DIFFERENCE_PCT' | 'ONLY_OPEN_INVOICE'
  | 'SPLIT_NUMBERS_IN_TEXT' | 'SPLIT_BY_CUSTOMER' | 'SPLIT_AMBIGUOUS' | 'AMOUNT_UNUSUAL' | 'RULE_TARGET_MISSING'
  | 'OWN_BANK_FEE' | 'PAYER_SHARED' | 'AI_SUGGESTION' | 'AI_AGREES'
  | 'REVENUE_CODE' | 'CONTRIBUTIONS_IN_TEXT' | 'INCOME_TAX_IN_TEXT' | 'PERIOD_IN_TEXT' | 'AMOUNT_EQUALS_OBLIGATION' | 'AMOUNT_LESS_THAN_OBLIGATION' | 'AMOUNT_MORE_THAN_OBLIGATION'
  | 'NO_OBLIGATION_FOR_PERIOD' | 'CLAIMS_MANUAL_PAYMENT' | 'MULTI_MONTH_PERIOD' | 'OTHER_PERIOD' | 'NO_PERIOD_LOOKBACK' | 'TREASURY_ACCOUNT'
  | 'CONTRIBUTION_GROUP' | 'MANUAL_EXPENSE';
export type Evidence = { code: EvidenceCode; params?: Record<string, string> };

/** Part of a payment: the invoice and the amount of the line that goes to it (line currency). */
export type Allocation = { invoiceId: string; amount: string };

export type Suggestion = {
  class: LineClass;
  customerId: string | null;
  customerName: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  score: number;
  band: MatchBand;
  evidence: Evidence[];
  /** For `CUSTOMER_PAYMENT`: where the money goes. Empty means "decide in the review". */
  allocations: Allocation[];
  /** Close the invoice although the amount is lower (bank or FX difference, 12.2.5). */
  writeOff: boolean;
  source: 'RULE' | 'DETERMINISTIC' | 'AI';
  /** For an obligation payment: the obligation(s) and the amount each receives. */
  obligations: ObligationAllocation[];
  /** For a duplicate: the manual expense the outflow seems to be (12.3.4). */
  expenseId: string | null;
  /** For an expense suggested by a rule: its category. */
  categoryId: string | null;
};

export type ReviewType = 'IN_MATCH' | 'IN_UNKNOWN' | 'IN_DIFF' | 'OUT_CATEGORY' | 'OUT_DUPLICATE' | 'OUT_OBLIGATION' | 'OUT_OBLIGATION_DIFF';

export type Proposal = {
  resolution: 'AUTO' | 'REVIEW' | 'REVIEW_NO_SUGGESTION';
  class: LineClass | null;
  band: MatchBand;
  score: number;
  evidence: Evidence[];
  /** Top three, best first. */
  suggestions: Suggestion[];
  customerId: string | null;
  invoiceId: string | null;
  allocations: Allocation[];
  /** For an obligation payment (`CONTRIBUTION_PAYMENT`, `INCOME_TAX_PAYMENT`). */
  obligations: ObligationAllocation[];
  /** For an `EXPENSE` decided by a rule: its category. */
  categoryId: string | null;
  appliedRuleId: string | null;
  reviewType: ReviewType | null;
};

const STOPWORDS = new Set([
  'doo', 'ad', 'dd', 'ltd', 'llc', 'gmbh', 'inc', 'sarl', 'pos', 'card', 'visa', 'mastercard', 'maestro', 'kartica',
  'placanje', 'uplata', 'isplata', 'transakcija', 'prenos', 'nalog', 'racun', 'banka', 'bank',
  'banja', 'luka', 'bijeljina', 'sarajevo', 'doboj', 'prijedor', 'trebinje', 'brcko', 'zvornik',
]);

/** Counterparty name key (business 12.4.2): the first tokens without digits, short words and stopwords. */
export function nameKey(text: string, tokens: number = MATCHING_CONFIG.nameKeyTokens): string {
  return normalizeName(text)
    .split(' ')
    .map((t) => t.replace(/\d+/g, ''))
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t))
    .slice(0, tokens)
    .join(' ');
}

const CARD_MARK = /\bAPP?ROVAL:|\bTERM:|\*{4,}\s*\d{4}\b/i;
/** A card purchase as the bank prints it: an approval code, a terminal id or a masked card number in the text. */
export const isCardPurchase = (description: string): boolean => CARD_MARK.test(description);

/**
 * Who the money went to (business 12.4.2). On a card purchase the bank names the card holder as the counterparty and the
 * shop only in the text ("...; TERM:JB393037; DON SERGIO,BULEVAR 8,BANJA LUKA,BA; ..."): the shop is the payee. Empty when a
 * card purchase does not say where it was made: the holder's name must never stand for every shop.
 */
export function payeeOf(line: Pick<MatchLine, 'counterpartyName' | 'description'>): string {
  if (!isCardPurchase(line.description)) return line.counterpartyName.trim() || line.description.trim();
  const shop = /\bTERM:[^;]*;\s*([^;,]+)/i.exec(line.description)?.[1] ?? '';
  return shop.replace(/\s+\d{6,}\s*$/, '').trim();
}

/** Account numbers and IBANs compare as upper-case alphanumerics. */
export const normalizeAccount = (value: string | null | undefined): string => (value ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();

/** Same key, or one is a whole-word prefix of the other (business 12.4.2). */
export function keysMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return long.startsWith(`${short} `);
}

const haystackOf = (l: MatchLine): string => ` ${normalizeName(`${l.counterpartyName} ${l.description} ${l.reference ?? ''}`)} `;

/** `2026-014` and `2026/014` both become ` 2026 014 `; the number must appear bounded by separators (no `14` in `114`). */
const numberNeedle = (n: string): string => ` ${normalizeName(n.replace(/[-/._]/g, ' '))} `;
const hasInvoiceNumber = (hay: string, number: string): boolean => {
  const needle = numberNeedle(number);
  return needle.trim().length >= 3 && hay.includes(needle);
};

const dec = (v: string): Decimal => new Decimal(v);
const eq = (a: string, b: string): boolean => dec(a).eq(b);
const r2 = (d: Decimal): string => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

export const bandOf = (score: number): MatchBand =>
  score >= MATCHING_CONFIG.bandHigh ? 'HIGH' : score >= MATCHING_CONFIG.bandMedium ? 'MEDIUM' : score > 0 ? 'LOW' : 'NONE';

/**
 * Converts at the fixed EUR/BAM peg (business 12.2.2). Other currency pairs need the CBBH rate of the bank date, which
 * the rates slice provides; until then they are not comparable and `undefined` keeps them out of the candidates.
 */
export function convertAtPeg(amount: string, from: string, to: string): string | undefined {
  if (from === to) return amount;
  if (from === 'EUR' && to === 'BAM') return r2(dec(amount).times(MATCHING_CONFIG.pegEurBam));
  if (from === 'BAM' && to === 'EUR') return r2(dec(amount).div(MATCHING_CONFIG.pegEurBam));
  return undefined;
}

const BANK_FEE_TEXT = /\b(naknada za (vodjenje|vodenje|odrzavanje|obradu|proviziju)|provizija|bank fee|account maintenance)\b/;

function none(): Proposal {
  return {
    resolution: 'REVIEW_NO_SUGGESTION', class: null, band: 'NONE', score: 0, evidence: [{ code: 'NO_CANDIDATE' }], suggestions: [], customerId: null,
    invoiceId: null, allocations: [], obligations: [], categoryId: null, appliedRuleId: null, reviewType: null,
  };
}

const certain = (cls: LineClass, evidence: Evidence[], extra: Partial<Proposal> = {}): Proposal => ({
  resolution: 'AUTO', class: cls, band: 'CERTAIN', score: 100, evidence, suggestions: [], customerId: null, invoiceId: null, allocations: [],
  obligations: [], categoryId: null, appliedRuleId: null, reviewType: null, ...extra,
});

/** The review item type of a line that waits for a human (business 12.5.2). */
export function reviewTypeOf(direction: MatchDirection, top: Suggestion | undefined): ReviewType {
  if (direction === 'OUT') {
    if (!top || top.obligations.length === 0) return 'OUT_CATEGORY';
    return top.evidence.some((e) => e.code === 'AMOUNT_LESS_THAN_OBLIGATION' || e.code === 'AMOUNT_MORE_THAN_OBLIGATION') ? 'OUT_OBLIGATION_DIFF' : 'OUT_OBLIGATION';
  }
  if (!top || top.class !== 'CUSTOMER_PAYMENT') return 'IN_UNKNOWN';
  const diff = top.writeOff || top.evidence.some((e) => e.code === 'AMOUNT_LESS_THAN_OPEN' || e.code === 'AMOUNT_MORE_THAN_OPEN');
  return diff ? 'IN_DIFF' : 'IN_MATCH';
}

function review(direction: MatchDirection, suggestions: Suggestion[]): Proposal {
  const top = suggestions[0];
  if (!top) return none();
  return {
    resolution: 'REVIEW', class: top.class, band: top.band, score: top.score, evidence: top.evidence,
    suggestions: suggestions.slice(0, 3), customerId: top.customerId, invoiceId: top.invoiceId, allocations: top.allocations,
    obligations: top.obligations, categoryId: top.categoryId, appliedRuleId: null, reviewType: reviewTypeOf(direction, top),
  };
}

type SuggestionInput = Partial<Pick<Suggestion, 'customerId' | 'customerName' | 'invoiceId' | 'invoiceNumber' | 'allocations' | 'writeOff' | 'source' | 'obligations' | 'expenseId' | 'categoryId'>> &
  Pick<Suggestion, 'class' | 'score' | 'evidence'>;
const suggestion = (s: SuggestionInput): Suggestion => ({
  customerId: null, customerName: null, invoiceId: null, invoiceNumber: null, allocations: [], writeOff: false, source: 'DETERMINISTIC', obligations: [], expenseId: null, categoryId: null, ...s, band: bandOf(s.score),
});

/** Rules that carry evidence: not disabled, not a shared payer alias (12.4.3). */
function findRule(line: MatchLine, rules: readonly MatchRuleInput[]): MatchRuleInput | undefined {
  // An obligation payment is never a rule's outcome: a rule cannot say which month it pays (business 12.3.2).
  const pool = rules.filter((r) => r.direction === line.direction && r.status !== 'DISABLED' && !r.shared && !OBLIGATION_CLASSES.includes(r.outcomeClass));
  const account = isCardPurchase(line.description) ? '' : normalizeAccount(line.counterpartyAccount);
  if (account) {
    const byAccount = pool.find((r) => r.keyType === 'ACCOUNT' && r.key === account);
    if (byAccount) return byAccount;
  }
  const key = nameKey(payeeOf(line));
  return pool
    .filter((r) => r.keyType === 'NAME_KEY' && keysMatch(r.key, key))
    .sort((a, b) => b.key.length - a.key.length)[0];
}

/** The key a human decision teaches (business 12.4.3): the best available, account over name key. */
export function ruleKeyOf(line: Pick<MatchLine, 'counterpartyAccount' | 'counterpartyName' | 'description'>): { keyType: 'ACCOUNT' | 'NAME_KEY'; key: string } | undefined {
  return ruleKeysOf(line)[0];
}

/** Every key a decision about a payer teaches (account and name key both, for an inflow linked to a customer). */
export function ruleKeysOf(line: Pick<MatchLine, 'counterpartyAccount' | 'counterpartyName' | 'description'>): { keyType: 'ACCOUNT' | 'NAME_KEY'; key: string }[] {
  const keys: { keyType: 'ACCOUNT' | 'NAME_KEY'; key: string }[] = [];
  const account = isCardPurchase(line.description) ? '' : normalizeAccount(line.counterpartyAccount);
  if (account) keys.push({ keyType: 'ACCOUNT', key: account });
  const key = nameKey(payeeOf(line));
  if (key) keys.push({ keyType: 'NAME_KEY', key });
  return keys;
}

/** The widened amount band of a rule used `uses` times (business 12.4.1); undefined while it has not been used enough. */
export function amountBand(min: string | null, max: string | null, uses: number): { min: string; max: string } | undefined {
  if (min === null || max === null || uses < MATCHING_CONFIG.bandMinUses) return undefined;
  return { min: r2(dec(min).times(1 - MATCHING_CONFIG.bandWiden)), max: r2(dec(max).times(1 + MATCHING_CONFIG.bandWiden)) };
}

/** Contradiction check (business 12.4.5): why a TRUSTED rule may not auto-apply to this line, as evidence. */
function contradiction(rule: MatchRuleInput, line: MatchLine): Evidence | undefined {
  if (rule.targetMissing) return { code: 'RULE_TARGET_MISSING' };
  if (rule.band) {
    const abs = dec(line.amount).abs();
    if (abs.lt(rule.band.min) || abs.gt(rule.band.max)) return { code: 'AMOUNT_UNUSUAL', params: { amount: r2(abs), min: rule.band.min, max: rule.band.max } };
  }
  return undefined;
}

/**
 * Deterministic first, AI never (this port-free scorer): own transfer → learned rule → invoice or customer
 * candidates → bank fee. A line is applied automatically only on a CERTAIN condition from the closed list below, else
 * it becomes a review item with ranked suggestions ("100% or ask", business 12.1.1).
 */
export function scoreLine(line: MatchLine, ctx: MatchContext): Proposal {
  const account = normalizeAccount(line.counterpartyAccount);
  // Hard rule: the counterparty is one of the SP's own accounts.
  if (account && ctx.ownAccounts.has(account)) {
    return certain(line.direction === 'IN' ? 'OWN_TRANSFER_IN' : 'OWN_TRANSFER_OUT', [{ code: 'OWN_ACCOUNT' }]);
  }
  return line.direction === 'IN' ? scoreInflow(line, ctx) : scoreOutflow(line, ctx);
}

type Cand = {
  inv: MatchInvoice;
  /** Open balance in the line's currency. */
  open: string;
  score: number;
  evidence: Evidence[];
  numberHit: boolean;
  /** `equal`: within tolerance of the open balance; `less`/`more`: clearly below/above it. */
  cmp: 'equal' | 'less' | 'more';
  peg: boolean;
};

const tolerance = (peg: boolean): Decimal => dec(peg ? MATCHING_CONFIG.pegTolerance : '0');

function candidates(line: MatchLine, ctx: Pick<MatchContext, 'invoices'>, rule: MatchRuleInput | undefined): Cand[] {
  const hay = haystackOf(line);
  const payerKey = nameKey(line.counterpartyName);
  const amount = dec(line.amount);
  const ruleCustomerId = rule?.outcomeClass === 'CUSTOMER_PAYMENT' ? rule.customerId : null;
  const limit = line.postedAt ? new Date(Date.parse(line.postedAt) + MATCHING_CONFIG.issueToleranceDays * 86_400_000).toISOString().slice(0, 10) : undefined;
  const openPerCustomer = new Map<string, number>();
  for (const i of ctx.invoices) openPerCustomer.set(i.customerId, (openPerCustomer.get(i.customerId) ?? 0) + 1);
  const out: Cand[] = [];
  for (const inv of ctx.invoices) {
    if (limit && inv.issueDate && inv.issueDate > limit) continue;
    const open = convertAtPeg(inv.openAmount, inv.currency, line.currency);
    if (open === undefined || !dec(open).gt(0)) continue;
    const peg = inv.currency !== line.currency;
    const evidence: Evidence[] = [];
    let score = 0;
    const numberHit = hasInvoiceNumber(hay, inv.number);
    if (numberHit) { score += 45; evidence.push({ code: 'INVOICE_NUMBER_IN_TEXT', params: { number: inv.number } }); }
    const diff = amount.minus(open);
    const cmp: Cand['cmp'] = diff.abs().lte(tolerance(peg)) ? 'equal' : diff.lt(0) ? 'less' : 'more';
    if (cmp === 'equal') { score += 35; evidence.push({ code: 'AMOUNT_EQUALS_INVOICE' }); if (peg) evidence.push({ code: 'AMOUNT_PEG' }); }
    else if (cmp === 'less') { score += 5; evidence.push({ code: 'AMOUNT_LESS_THAN_OPEN', params: { open } }); }
    else evidence.push({ code: 'AMOUNT_MORE_THAN_OPEN', params: { open } });
    const byRule = ruleCustomerId === inv.customerId;
    const byName = payerKey !== '' && keysMatch(payerKey, nameKey(inv.customerName));
    if (byRule || byName) {
      score += byRule && rule?.keyType === 'ACCOUNT' ? 25 : 20;
      evidence.push({ code: 'PAYER_IS_CUSTOMER', params: { customer: inv.customerName } });
      if (openPerCustomer.get(inv.customerId) === 1) { score += 10; evidence.push({ code: 'ONLY_OPEN_INVOICE' }); }
    } else if (ruleCustomerId && ruleCustomerId !== inv.customerId) {
      score -= 40;
    }
    out.push({ inv, open, score: Math.max(0, Math.min(100, score)), evidence, numberHit, cmp, peg });
  }
  return out;
}

/**
 * Whether an inflow is this invoice paid in full by its customer (business 12.1.7): the amount is the open balance and
 * the payer is the customer, by name, by the invoice number in the text, or because the line already names them
 * (`knownCustomerId`). Used for a payment booked as income before its invoice existed; learned rules are not consulted.
 */
export function fullPaymentOf(line: MatchLine, invoice: MatchInvoice, knownCustomerId: string | null): { allocation: Allocation; evidence: Evidence[] } | undefined {
  if (line.direction !== 'IN') return undefined;
  const [c] = candidates(line, { invoices: [invoice] }, undefined);
  if (!c || c.cmp !== 'equal') return undefined;
  const byCustomer = c.numberHit || knownCustomerId === invoice.customerId || c.evidence.some((e) => e.code === 'PAYER_IS_CUSTOMER');
  return byCustomer ? { allocation: { invoiceId: invoice.id, amount: c.open }, evidence: c.evidence } : undefined;
}

/** Subsets of 2..max invoices whose open balances sum exactly to the line (business 12.2.6). At most `comboMaxItems` considered. */
function combos(items: readonly Cand[], amount: Decimal, tol: Decimal): Cand[][] {
  const pool = items.slice(0, MATCHING_CONFIG.comboMaxItems);
  const found: Cand[][] = [];
  const walk = (start: number, chosen: Cand[], sum: Decimal): void => {
    if (chosen.length >= 2 && sum.minus(amount).abs().lte(tol)) found.push([...chosen]);
    if (chosen.length >= MATCHING_CONFIG.comboMaxInvoices || found.length > 5) return;
    for (let i = start; i < pool.length; i++) {
      const next = sum.plus(pool[i]!.open);
      if (next.gt(amount.plus(tol))) continue;
      chosen.push(pool[i]!);
      walk(i + 1, chosen, next);
      chosen.pop();
    }
  };
  walk(0, [], dec('0'));
  return found;
}

const alloc = (cs: readonly Cand[]): Allocation[] => cs.map((c) => ({ invoiceId: c.inv.id, amount: c.open }));

function scoreInflow(line: MatchLine, ctx: MatchContext): Proposal {
  const payerKey = nameKey(line.counterpartyName);
  const rule = findRule(line, ctx.rules);
  const ruleCustomer = rule?.customerId ? ctx.customers.find((c) => c.id === rule.customerId) : undefined;
  const amount = dec(line.amount);
  const all = candidates(line, ctx, rule);
  const ranked = all.filter((c) => c.score >= 40).sort((a, b) => b.score - a.score);
  const rival = (except: readonly Cand[]): boolean => ranked.some((c) => !except.includes(c) && c.score >= MATCHING_CONFIG.ambiguityFloor);
  const ruleTrustedCustomer = rule && rule.status === 'TRUSTED' && rule.outcomeClass === 'CUSTOMER_PAYMENT' && !contradiction(rule, line) ? rule.customerId : null;

  // IN-C1, IN-C2: exactly one invoice whose number is in the text.
  const numbered = ranked.filter((c) => c.numberHit);
  const single = numbered.length === 1 ? numbered[0]! : undefined;
  if (single && !rival([single])) {
    if (single.cmp === 'equal') {
      return certain('CUSTOMER_PAYMENT', single.evidence, { customerId: single.inv.customerId, invoiceId: single.inv.id, allocations: [{ invoiceId: single.inv.id, amount: single.open }] });
    }
    if (single.cmp === 'less' && ruleTrustedCustomer === single.inv.customerId) {
      return certain('CUSTOMER_PAYMENT', single.evidence, {
        customerId: single.inv.customerId, invoiceId: single.inv.id, allocations: [{ invoiceId: single.inv.id, amount: r2(amount) }], appliedRuleId: rule!.id,
      });
    }
  }

  // IN-C4: two to six invoices of one customer whose numbers are all in the text and whose balances sum to the line.
  if (numbered.length >= 2 && numbered.length <= MATCHING_CONFIG.comboMaxInvoices && new Set(numbered.map((c) => c.inv.customerId)).size === 1) {
    const tol = tolerance(numbered.some((c) => c.peg));
    const sum = numbered.reduce((s, c) => s.plus(c.open), dec('0'));
    if (sum.minus(amount).abs().lte(tol)) {
      return certain('CUSTOMER_PAYMENT', [{ code: 'SPLIT_NUMBERS_IN_TEXT', params: { count: String(numbered.length) } }], {
        customerId: numbered[0]!.inv.customerId, invoiceId: numbered[0]!.inv.id, allocations: alloc(numbered),
      });
    }
  }

  // Learned rule for this payer.
  const suggestions: Suggestion[] = [];
  if (rule) {
    const trusted = rule.status === 'TRUSTED';
    const ruleEvidence: Evidence[] = [{ code: rule.keyType === 'ACCOUNT' ? 'RULE_ACCOUNT' : 'RULE_NAME' }];
    const bad = trusted ? contradiction(rule, line) : undefined;
    if (trusted && !bad && rule.outcomeClass !== 'CUSTOMER_PAYMENT') {
      return certain(rule.outcomeClass, ruleEvidence, { customerId: rule.customerId, appliedRuleId: rule.id });
    }
    if (trusted && !bad && rule.outcomeClass === 'CUSTOMER_PAYMENT' && rule.keyType === 'ACCOUNT' && rule.customerId) {
      // IN-C3: the payer is known by account, the customer has exactly one open invoice, the amount is exact.
      const theirs = all.filter((c) => c.inv.customerId === rule.customerId);
      const only = theirs.length === 1 ? theirs[0]! : undefined;
      if (only && only.cmp === 'equal' && !rival([only])) {
        return certain('CUSTOMER_PAYMENT', [...ruleEvidence, ...only.evidence], {
          customerId: only.inv.customerId, invoiceId: only.inv.id, allocations: [{ invoiceId: only.inv.id, amount: only.open }], appliedRuleId: rule.id,
        });
      }
    }
    if (rule.outcomeClass !== 'CUSTOMER_PAYMENT') {
      suggestions.push(suggestion({
        class: rule.outcomeClass, customerId: rule.customerId, customerName: ruleCustomer?.name ?? null,
        score: bad ? 85 : trusted ? 80 : 70, source: 'RULE', evidence: [...ruleEvidence, ...(bad ? [bad] : trusted ? [] : [{ code: 'RULE_SUGGEST' as const }])],
      }));
    }
  }

  // Invoice suggestions: the single-invoice readings (full, partial, closing a difference, overpayment).
  for (const c of ranked) {
    const base = { class: 'CUSTOMER_PAYMENT' as const, customerId: c.inv.customerId, customerName: c.inv.customerName, invoiceId: c.inv.id, invoiceNumber: c.inv.number };
    if (c.cmp === 'less') {
      const pct = dec(c.open).minus(amount).div(c.open);
      suggestions.push(suggestion({ ...base, score: Math.min(c.score, 99), evidence: c.evidence, allocations: [{ invoiceId: c.inv.id, amount: r2(amount) }] }));
      if (pct.lte(MATCHING_CONFIG.writeOffMaxPct)) {
        suggestions.push(suggestion({
          ...base, score: Math.min(c.score + 5, 99), writeOff: true, allocations: [{ invoiceId: c.inv.id, amount: r2(amount) }],
          evidence: [...c.evidence, { code: 'DIFFERENCE_PCT', params: { pct: pct.times(100).toDecimalPlaces(1).toString() } }],
        }));
      }
    } else if (c.cmp === 'more') {
      suggestions.push(suggestion({ ...base, score: Math.min(c.score, 99), evidence: c.evidence, allocations: [{ invoiceId: c.inv.id, amount: c.open }] }));
    } else {
      suggestions.push(suggestion({ ...base, score: Math.min(c.score, 99), evidence: c.evidence, allocations: [{ invoiceId: c.inv.id, amount: c.open }] }));
    }
  }

  // Combination search by customer: no single invoice fits, but a unique set of one customer's invoices does (12.2.6).
  if (!suggestions.some((s) => s.class === 'CUSTOMER_PAYMENT' && s.evidence.some((e) => e.code === 'AMOUNT_EQUALS_INVOICE'))) {
    const customerIds = new Set<string>();
    if (ruleTrustedCustomer ?? rule?.customerId) customerIds.add((ruleTrustedCustomer ?? rule?.customerId)!);
    for (const c of all) if (payerKey !== '' && keysMatch(payerKey, nameKey(c.inv.customerName))) customerIds.add(c.inv.customerId);
    for (const id of customerIds) {
      const theirs = all.filter((c) => c.inv.customerId === id);
      if (theirs.length < 2) continue;
      const sets = combos(theirs, amount, tolerance(theirs.some((c) => c.peg)));
      if (sets.length === 0) continue;
      for (const set of sets.slice(0, 2)) {
        suggestions.push(suggestion({
          class: 'CUSTOMER_PAYMENT', customerId: id, customerName: set[0]!.inv.customerName, invoiceId: set[0]!.inv.id, invoiceNumber: set[0]!.inv.number,
          score: sets.length === 1 ? 88 : 65, allocations: alloc(set),
          evidence: [{ code: sets.length === 1 ? 'SPLIT_BY_CUSTOMER' : 'SPLIT_AMBIGUOUS', params: { numbers: set.map((c) => c.inv.number).join(', ') } }],
        }));
      }
    }
  }

  // The payer is a known customer but nothing ties the payment to an invoice.
  if (suggestions.length === 0 && payerKey) {
    const hits = ctx.customers.filter((c) => keysMatch(payerKey, nameKey(c.name)));
    if (hits.length === 1) {
      const c = hits[0]!;
      suggestions.push(suggestion({ class: 'INCOME_NO_INVOICE', customerId: c.id, customerName: c.name, score: 60, evidence: [{ code: 'CUSTOMER_NAME_MATCH', params: { customer: c.name } }] }));
    }
  }
  return review('IN', dedupe(suggestions).sort((a, b) => b.score - a.score));
}

/** Two readings of the same invoice with the same effect are one suggestion. */
function dedupe(list: Suggestion[]): Suggestion[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const key = `${s.class}|${s.customerId}|${s.writeOff}|${s.allocations.map((a) => `${a.invoiceId}:${a.amount}`).join(',')}|${s.obligations.map((a) => `${a.obligationId}:${a.amount}:${a.claim}`).join(',')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Public revenue first (business 12.3.2): a revenue code or a treasury account is identity evidence and beats any
 * learned category rule. `undefined`: nothing marks the line as public revenue.
 */
function scorePublicRevenue(line: MatchLine, ctx: MatchContext): Proposal | undefined {
  if (!ctx.expected || !line.postedAt) return undefined;
  const facts = readLineFacts({ description: line.description, reference: line.reference, postedAt: line.postedAt }, line.facts);
  const reading = readPublicRevenue(
    { amount: line.amount, counterpartyAccount: line.counterpartyAccount, counterpartyName: line.counterpartyName,
      text: [line.description, line.reference].filter(Boolean).join(' '), postedAt: line.postedAt, facts },
    { expected: ctx.expected, treasuryAccounts: ctx.treasuryAccounts ?? new Set() },
  );
  if (!reading) return undefined;
  const sure = reading.candidates.find((c) => c.certain);
  if (sure) return certain(obligationClassOf(sure.allocations[0]!.kind), sure.evidence, { obligations: sure.allocations });
  const list = reading.candidates
    .map((c) => suggestion({ class: obligationClassOf(c.allocations[0]!.kind), score: c.score, evidence: c.evidence, obligations: c.allocations }))
    .sort((a, b) => b.score - a.score);
  // Public revenue with nothing that fits is still a question about an obligation, never a silent expense.
  if (list.length === 0) return { ...none(), evidence: [facts.revenueCode ? { code: 'REVENUE_CODE', params: { code: facts.revenueCode } } : { code: 'TREASURY_ACCOUNT' }, { code: 'NO_CANDIDATE' }], reviewType: 'OUT_OBLIGATION' };
  return review('OUT', list);
}

const categoryOf = (rule: MatchRuleInput): string | null => (rule.outcomeClass === 'EXPENSE' ? rule.categoryId ?? null : null);

function scoreOutflow(line: MatchLine, ctx: MatchContext): Proposal {
  const publicRevenue = scorePublicRevenue(line, ctx);
  if (publicRevenue) return publicRevenue;
  const hay = haystackOf(line);
  const rule = findRule(line, ctx.rules);
  if (rule) {
    const evidence: Evidence[] = [{ code: rule.keyType === 'ACCOUNT' ? 'RULE_ACCOUNT' : 'RULE_NAME' }];
    const bad = rule.status === 'TRUSTED' ? contradiction(rule, line) : undefined;
    if (rule.status === 'TRUSTED' && !bad) return certain(rule.outcomeClass, evidence, { appliedRuleId: rule.id, categoryId: categoryOf(rule) });
    return review('OUT', [suggestion({
      class: rule.outcomeClass, categoryId: categoryOf(rule), score: bad ? 85 : 70, source: 'RULE', evidence: [...evidence, bad ?? { code: 'RULE_SUGGEST' }],
    })]);
  }
  const hasFee = line.fee !== null && dec(line.fee).gt(0);
  const feeText = BANK_FEE_TEXT.test(hay.trim());
  // OUT-C7: the SP's own bank charging a fee it describes in words.
  if (feeText && ctx.ownBankKeys && [...ctx.ownBankKeys].some((k) => keysMatch(k, nameKey(line.counterpartyName)))) {
    return certain('BANK_FEE', [{ code: 'OWN_BANK_FEE' }]);
  }
  if (hasFee || feeText) {
    return review('OUT', [suggestion({ class: 'BANK_FEE', score: 90, evidence: [{ code: hasFee ? 'BANK_FEE_FIELD' : 'BANK_FEE_TEXT' }] })]);
  }
  return none();
}

/** OUT-C2: a line of a contribution group that together pays one month (business 12.3.2). */
export function groupedContribution(allocation: ObligationAllocation, count: number): Proposal {
  return certain(obligationClassOf(allocation.kind), [{ code: 'CONTRIBUTION_GROUP', params: { count: String(count), period: showPeriod(allocation.period) } }], { obligations: [allocation] });
}

/** A CERTAIN result turned into the question it would have answered: the same effect as the one suggestion, never auto (undo, 12.2.9). */
export function demoteAuto(p: Proposal, direction: MatchDirection): Proposal {
  if (p.resolution !== 'AUTO' || !p.class) return p;
  return review(direction, [suggestion({
    class: p.class, customerId: p.customerId, invoiceId: p.invoiceId, allocations: p.allocations, obligations: p.obligations, categoryId: p.categoryId, score: 95, evidence: p.evidence,
    source: p.appliedRuleId ? 'RULE' : 'DETERMINISTIC',
  })]);
}

/** A manual expense with no bank line (business 12.3.4). */
export type ManualExpense = { id: string; date: string; title: string; supplier: string | null; amount: string; currency: string };
/** An outflow as the duplicate check sees it: the amount is positive. */
export type TwinLine = { postedAt: string; amount: string; currency: string; text: string };

const significant = (text: string): Set<string> => new Set(nameKey(text, 100).split(' ').filter(Boolean));
const daysApart = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * The manual expense a bank outflow seems to be (business 12.3.4): exactly the same amount and currency, at most 42 days
 * apart, and a significant word in common. The nearest in time wins.
 */
export function findManualTwin(line: TwinLine, expenses: readonly ManualExpense[]): ManualExpense | undefined {
  const words = significant(line.text);
  return expenses
    .filter((e) => e.currency === line.currency && eq(e.amount, line.amount) && daysApart(e.date, line.postedAt) <= MATCHING_CONFIG.duplicateWindowDays
      && [...significant(`${e.title} ${e.supplier ?? ''}`)].some((w) => words.has(w)))
    .sort((a, b) => daysApart(a.date, line.postedAt) - daysApart(b.date, line.postedAt))[0];
}

/** The proposal turned into the question "is this the expense you typed?"; what the engine thought before stays as the next suggestion. */
export function duplicateOf(p: Proposal, twin: ManualExpense): Proposal {
  const [y, m, d] = twin.date.split('-');
  const cls: LineClass = p.class === 'BANK_FEE' ? 'BANK_FEE' : 'EXPENSE';
  return {
    ...review('OUT', [
      suggestion({ class: cls, score: 90, evidence: [{ code: 'MANUAL_EXPENSE', params: { title: twin.title, date: `${d}.${m}.${y}` } }], expenseId: twin.id }),
      ...p.suggestions,
    ]),
    reviewType: 'OUT_DUPLICATE',
  };
}

/** One line of the AI answer (business 12.4.6), already validated and mapped to ids that exist. */
export type AiVerdict = { class: LineClass; confidence: number; customerId: string | null; invoiceIds: string[]; customerName?: string | null; explanation?: string };

/**
 * Merges an AI verdict into a proposal that is not CERTAIN (business 12.1.5): its own score is capped below HIGH, and
 * it can lift a deterministic candidate it agrees with by at most `aiBoost`. Never produces AUTO.
 */
export function mergeAi(p: Proposal, direction: MatchDirection, v: AiVerdict, invoices: readonly MatchInvoice[]): Proposal {
  if (p.resolution === 'AUTO') return p;
  const score = Math.min(MATCHING_CONFIG.aiMaxScore, Math.round(Math.max(0, Math.min(1, v.confidence)) * MATCHING_CONFIG.aiMaxScore));
  const invs = v.invoiceIds.map((id) => invoices.find((i) => i.id === id)).filter((i): i is MatchInvoice => !!i);
  const agrees = p.suggestions.findIndex((s) => s.class === v.class && (s.customerId === v.customerId || v.customerId === null) && (invs.length === 0 || s.invoiceId === invs[0]!.id));
  if (agrees >= 0) {
    const list = p.suggestions.map((s, i) => (i === agrees
      ? { ...s, score: Math.min(MATCHING_CONFIG.aiMaxScore + MATCHING_CONFIG.aiBoost, s.score + MATCHING_CONFIG.aiBoost, 99), evidence: [...s.evidence, { code: 'AI_AGREES' as const }] }
      : s)).map((s) => ({ ...s, band: bandOf(s.score) }));
    return review(direction, list.sort((a, b) => b.score - a.score));
  }
  const customerName = v.customerName ?? invs[0]?.customerName ?? null;
  const ai = suggestion({
    class: v.class, customerId: v.customerId, customerName, invoiceId: invs[0]?.id ?? null, invoiceNumber: invs[0]?.number ?? null,
    score, source: 'AI', evidence: [{ code: 'AI_SUGGESTION', ...(v.explanation ? { params: { explanation: v.explanation } } : {}) }],
    allocations: v.class === 'CUSTOMER_PAYMENT' ? invs.map((i) => ({ invoiceId: i.id, amount: i.openAmount })) : [],
  });
  return review(direction, [...p.suggestions, ai].sort((a, b) => b.score - a.score));
}
