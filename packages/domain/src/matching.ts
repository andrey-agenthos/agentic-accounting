import Decimal from 'decimal.js';
import { normalizeName } from './text';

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
  | 'EXPENSE' | 'BANK_FEE' | 'OWN_TRANSFER_OUT' | 'IGNORE';
export const LINE_CLASSES: readonly LineClass[] = [
  'CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'OWN_TRANSFER_IN', 'EXPENSE', 'BANK_FEE', 'OWN_TRANSFER_OUT', 'IGNORE',
];

/** Config seeds (business 12.1.5); they become `matching.*` settings when the settings slice exists. */
export const MATCHING_CONFIG = { ambiguityFloor: 60, bandHigh: 85, bandMedium: 60, nameKeyTokens: 4 } as const;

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
};
export type MatchInvoice = { id: string; number: string; customerId: string; customerName: string; openAmount: string; currency: string };
export type MatchCustomer = { id: string; name: string };
export type MatchRuleInput = {
  id: string;
  direction: MatchDirection;
  keyType: 'ACCOUNT' | 'NAME_KEY';
  key: string;
  outcomeClass: LineClass;
  customerId: string | null;
  status: 'TRUSTED' | 'SUGGEST' | 'DISABLED';
};
export type MatchContext = {
  invoices: readonly MatchInvoice[];
  customers: readonly MatchCustomer[];
  rules: readonly MatchRuleInput[];
  /** Normalized account numbers of the SP's own accounts. */
  ownAccounts: ReadonlySet<string>;
};

export type EvidenceCode =
  | 'OWN_ACCOUNT' | 'RULE_ACCOUNT' | 'RULE_NAME' | 'RULE_SUGGEST' | 'INVOICE_NUMBER_IN_TEXT' | 'AMOUNT_EQUALS_INVOICE'
  | 'PAYER_IS_CUSTOMER' | 'CUSTOMER_NAME_MATCH' | 'BANK_FEE_TEXT' | 'BANK_FEE_FIELD' | 'NO_CANDIDATE';
export type Evidence = { code: EvidenceCode; params?: Record<string, string> };

export type Suggestion = {
  class: LineClass;
  customerId: string | null;
  customerName: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  score: number;
  band: MatchBand;
  evidence: Evidence[];
};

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
  appliedRuleId: string | null;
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

const eq = (a: string, b: string): boolean => new Decimal(a).eq(b);

export const bandOf = (score: number): MatchBand =>
  score >= MATCHING_CONFIG.bandHigh ? 'HIGH' : score >= MATCHING_CONFIG.bandMedium ? 'MEDIUM' : score > 0 ? 'LOW' : 'NONE';

const BANK_FEE_TEXT = /\b(naknada za (vodjenje|vodenje|odrzavanje|obradu|proviziju)|provizija|bank fee|account maintenance)\b/;

function none(): Proposal {
  return { resolution: 'REVIEW_NO_SUGGESTION', class: null, band: 'NONE', score: 0, evidence: [{ code: 'NO_CANDIDATE' }], suggestions: [], customerId: null, invoiceId: null, appliedRuleId: null };
}

const certain = (cls: LineClass, evidence: Evidence[], extra: Partial<Proposal> = {}): Proposal => ({
  resolution: 'AUTO', class: cls, band: 'CERTAIN', score: 100, evidence, suggestions: [], customerId: null, invoiceId: null, appliedRuleId: null, ...extra,
});

function review(suggestions: Suggestion[]): Proposal {
  const top = suggestions[0];
  if (!top) return none();
  return {
    resolution: 'REVIEW', class: top.class, band: top.band, score: top.score, evidence: top.evidence,
    suggestions: suggestions.slice(0, 3), customerId: top.customerId, invoiceId: top.invoiceId, appliedRuleId: null,
  };
}

const suggestion = (s: Omit<Suggestion, 'band'>): Suggestion => ({ ...s, band: bandOf(s.score) });

function findRule(line: MatchLine, rules: readonly MatchRuleInput[]): MatchRuleInput | undefined {
  const pool = rules.filter((r) => r.direction === line.direction && r.status !== 'DISABLED');
  const account = normalizeAccount(line.counterpartyAccount);
  if (account) {
    const byAccount = pool.find((r) => r.keyType === 'ACCOUNT' && r.key === account);
    if (byAccount) return byAccount;
  }
  const key = nameKey(line.counterpartyName || line.description);
  return pool
    .filter((r) => r.keyType === 'NAME_KEY' && keysMatch(r.key, key))
    .sort((a, b) => b.key.length - a.key.length)[0];
}

/** The key a human decision teaches (business 12.4.3): the best available, account over name key. */
export function ruleKeyOf(line: Pick<MatchLine, 'counterpartyAccount' | 'counterpartyName' | 'description'>): { keyType: 'ACCOUNT' | 'NAME_KEY'; key: string } | undefined {
  const account = normalizeAccount(line.counterpartyAccount);
  if (account) return { keyType: 'ACCOUNT', key: account };
  const key = nameKey(line.counterpartyName || line.description);
  return key ? { keyType: 'NAME_KEY', key } : undefined;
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

function scoreInflow(line: MatchLine, ctx: MatchContext): Proposal {
  const hay = haystackOf(line);
  const payerKey = nameKey(line.counterpartyName);
  const rule = findRule(line, ctx.rules);
  const ruleCustomer = rule?.customerId ? ctx.customers.find((c) => c.id === rule.customerId) : undefined;
  const open = ctx.invoices.filter((i) => i.currency === line.currency && new Decimal(i.openAmount).gt(0));

  const candidates = open.map((inv) => {
    const evidence: Evidence[] = [];
    let score = 0;
    if (hasInvoiceNumber(hay, inv.number)) { score += 50; evidence.push({ code: 'INVOICE_NUMBER_IN_TEXT', params: { number: inv.number } }); }
    const amountEqual = eq(inv.openAmount, line.amount);
    if (amountEqual) { score += 35; evidence.push({ code: 'AMOUNT_EQUALS_INVOICE' }); }
    const payerIsCustomer = (payerKey !== '' && keysMatch(payerKey, nameKey(inv.customerName))) || (ruleCustomer?.id === inv.customerId);
    if (payerIsCustomer) { score += 15; evidence.push({ code: 'PAYER_IS_CUSTOMER', params: { customer: inv.customerName } }); }
    return { inv, score, evidence, numberHit: score >= 50 && evidence.some((e) => e.code === 'INVOICE_NUMBER_IN_TEXT'), amountEqual };
  }).filter((c) => c.score >= 50).sort((a, b) => b.score - a.score);

  // CERTAIN (invoice): the number is in the text, the amount equals the open amount, nobody else comes close.
  const best = candidates[0];
  if (best && best.numberHit && best.amountEqual && !candidates.slice(1).some((c) => c.score >= MATCHING_CONFIG.ambiguityFloor)) {
    return certain('CUSTOMER_PAYMENT', best.evidence, { customerId: best.inv.customerId, invoiceId: best.inv.id });
  }

  const suggestions: Suggestion[] = candidates.map((c) => suggestion({
    class: 'CUSTOMER_PAYMENT', customerId: c.inv.customerId, customerName: c.inv.customerName, invoiceId: c.inv.id, invoiceNumber: c.inv.number,
    score: Math.min(c.score, 99), evidence: c.evidence,
  }));

  // Learned rule for this payer.
  if (rule) {
    const trusted = rule.status === 'TRUSTED';
    const ruleEvidence: Evidence[] = [{ code: rule.keyType === 'ACCOUNT' ? 'RULE_ACCOUNT' : 'RULE_NAME' }];
    if (trusted && rule.outcomeClass !== 'CUSTOMER_PAYMENT') {
      return certain(rule.outcomeClass, ruleEvidence, { customerId: rule.customerId, appliedRuleId: rule.id });
    }
    if (trusted && rule.outcomeClass === 'CUSTOMER_PAYMENT') {
      // The payer is known; CERTAIN only when exactly one open invoice of that customer carries exactly this amount.
      const same = open.filter((i) => i.customerId === rule.customerId && eq(i.openAmount, line.amount));
      const only = same.length === 1 ? same[0] : undefined;
      if (only && !candidates.some((c) => c.inv.id !== only.id && c.score >= MATCHING_CONFIG.ambiguityFloor)) {
        return certain('CUSTOMER_PAYMENT', [...ruleEvidence, { code: 'AMOUNT_EQUALS_INVOICE' }], { customerId: only.customerId, invoiceId: only.id, appliedRuleId: rule.id });
      }
    }
    if (!suggestions.some((s) => s.class === rule.outcomeClass && s.customerId === rule.customerId)) {
      suggestions.push(suggestion({
        class: rule.outcomeClass, customerId: rule.customerId, customerName: ruleCustomer?.name ?? null, invoiceId: null, invoiceNumber: null,
        score: trusted ? 80 : 70, evidence: [...ruleEvidence, ...(trusted ? [] : [{ code: 'RULE_SUGGEST' as const }])],
      }));
    }
  }

  // The payer is a known customer but nothing ties the payment to an invoice.
  if (suggestions.length === 0 && payerKey) {
    const hits = ctx.customers.filter((c) => keysMatch(payerKey, nameKey(c.name)));
    if (hits.length === 1) {
      const c = hits[0]!;
      suggestions.push(suggestion({
        class: 'INCOME_NO_INVOICE', customerId: c.id, customerName: c.name, invoiceId: null, invoiceNumber: null,
        score: 60, evidence: [{ code: 'CUSTOMER_NAME_MATCH', params: { customer: c.name } }],
      }));
    }
  }
  return review(suggestions.sort((a, b) => b.score - a.score));
}

function scoreOutflow(line: MatchLine, ctx: MatchContext): Proposal {
  const rule = findRule(line, ctx.rules);
  if (rule) {
    const evidence: Evidence[] = [{ code: rule.keyType === 'ACCOUNT' ? 'RULE_ACCOUNT' : 'RULE_NAME' }];
    if (rule.status === 'TRUSTED') return certain(rule.outcomeClass, evidence, { appliedRuleId: rule.id });
    return review([suggestion({ class: rule.outcomeClass, customerId: null, customerName: null, invoiceId: null, invoiceNumber: null, score: 70, evidence: [...evidence, { code: 'RULE_SUGGEST' }] })]);
  }
  const hay = haystackOf(line);
  const hasFee = line.fee !== null && new Decimal(line.fee).gt(0);
  if (hasFee || BANK_FEE_TEXT.test(hay.trim())) {
    return review([suggestion({
      class: 'BANK_FEE', customerId: null, customerName: null, invoiceId: null, invoiceNumber: null,
      score: 90, evidence: [{ code: hasFee ? 'BANK_FEE_FIELD' : 'BANK_FEE_TEXT' }],
    })]);
  }
  return none();
}
