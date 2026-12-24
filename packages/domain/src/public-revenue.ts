import Decimal from 'decimal.js';
import { normalizeName } from './text';
import type { Evidence } from './matching';

/**
 * Public revenue payments on a bank line (business 12.3.2): reading the facts a payment slip leaves in the bank text,
 * and matching them to the payments the SP is expected to make. Pure, no I/O.
 *
 * Two halves, kept apart on purpose so either can move to VorxOS later (tech spec 05 §5.5):
 * - **facts** (`readPaymentFacts`): what any reader of a statement can extract (revenue code, tax period). A parser
 *   may deliver them on the parsed line; when it does not, the app reads them from the text.
 * - **expected payments** (`ExpectedPayment`): a generic list of open items (kind, period, amount). The app builds it
 *   from its obligations; another engine would receive the same list and return the same allocations.
 */

export type PublicKind = 'CONTRIBUTIONS' | 'INCOME_TAX' | 'OTHER_PUBLIC_REVENUE';
/** The kinds an expected payment can have; other public revenue (fees) is not an obligation of the app. */
export type ExpectedKind = 'CONTRIBUTIONS' | 'INCOME_TAX';

/** What a payment slip leaves in the bank text. Dates are `YYYY-MM-DD`; null when the text does not say. */
export type PaymentFacts = { revenueCode: string | null; periodFrom: string | null; periodTo: string | null };

/** One payment the SP is expected to make (an obligation), in BAM. `period` is `YYYY-MM`. */
export type ExpectedPayment = {
  id: string;
  kind: ExpectedKind;
  period: string;
  /** What is owed. */
  amount: string;
  /** What is still open (owed minus paid). */
  open: string;
  /** Paid by hand ("Označi kao plaćeno") with no bank line yet: a bank line of this amount claims it (12.3.2 item 6). */
  claimable: string;
};

/** Where (part of) a line goes: an obligation and the amount it receives. `claim` takes over a manual payment instead of adding one. */
export type ObligationAllocation = { obligationId: string; kind: ExpectedKind; period: string; amount: string; claim: boolean };

/** One reading of a line as a public revenue payment. `certain` readings apply without asking (OUT-C1, C3, C4, item 6). */
export type PublicCandidate = { allocations: ObligationAllocation[]; score: number; certain: boolean; evidence: Evidence[] };

/**
 * The verdict on a line. `undefined` from `readPublicRevenue`: nothing says the line is public revenue, score it as
 * any other outflow. `kind` null: only the treasury account says so (item 4).
 */
export type PublicReading = { kind: PublicKind | null; candidates: PublicCandidate[] };

/** `matching.out.*` seeds (business 12.3.2). */
export const PUBLIC_REVENUE_CONFIG = {
  /** Months before the payment month searched when the text states no period. */
  lookbackMonths: 3,
  /** A contribution group may differ from the obligation by this much (bank rounding per line). */
  groupTolerance: '0.05',
  /** An exact amount means within one pfenning. */
  tolerance: '0.01',
} as const;

const dec = (v: string): Decimal => new Decimal(v);
const r2 = (d: Decimal): string => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const near = (a: string, b: string, tol: string = PUBLIC_REVENUE_CONFIG.tolerance): boolean => dec(a).minus(b).abs().lte(tol);
const pad = (n: number): string => String(n).padStart(2, '0');
const lastDay = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
const validDate = (y: number, m: number, d: number): boolean => m >= 1 && m <= 12 && d >= 1 && d <= lastDay(y, m) && y >= 2000 && y <= 2100;
const iso = (y: number, m: number, d: number): string => `${y}-${pad(m)}-${pad(d)}`;
/** Evidence is shown as written on a slip: `10/2026`, `01.10.2026`. */
export const showPeriod = (period: string): string => `${period.slice(5, 7)}/${period.slice(0, 4)}`;
const showDate = (d: string): string => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/* ---------------- facts ---------------- */

/** 712xxx, 713xxx, 714-716xxx; also printed with four leading zeros ("0000712199"), never inside a longer number. */
const CODE = /(?:^|\D)(?:0000)?(71[2-6]\d{3})(?!\d)/;
const RANGE = /(?:^|\D)(\d{1,2})\.(\d{1,2})\.(\d{4})\.?\s*(?:do|-|–)\s*(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/;
/** The slip fields some banks print: "01/10/26 31/10/26". Two dates with nothing between them are a period only as whole months. */
const SLIP_RANGE = /(?:^|\D)(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})(?:\s*(?:do|-|–)\s*|\s+)(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})(?!\d)/;
const MONTH_NUMBER = /(?:^|[^\d.])(0?[1-9]|1[0-2])\s*[/.]\s*(20\d{2})(?![\d.])/;
const MONTH_NAMES: [RegExp, number][] = [
  [/januar/, 1], [/februar/, 2], [/mart/, 3], [/april/, 4], [/\bmaj/, 5], [/\bjuni?\b/, 6], [/\bjuli?\b/, 7], [/a[uv]gust/, 8],
  [/septemb(ar|ra)/, 9], [/oktob(ar|ra)/, 10], [/novemb(ar|ra)/, 11], [/decemb(ar|ra)/, 12],
];

/**
 * Reads the revenue code and the tax period from the payment text (description and reference). The period is read
 * from "Period od 01.10.2026 do 31.10.2026", "01.10.2026-31.10.2026", "za oktobar 2026" or "10/2026"; a single
 * payment date ("18.11.2026") is not a period.
 */
export function readPaymentFacts(...texts: (string | null | undefined)[]): PaymentFacts {
  const raw = texts.filter(Boolean).join(' ');
  const code = CODE.exec(raw)?.[1] ?? null;
  const range = RANGE.exec(raw);
  if (range) {
    const [d1, m1, y1, d2, m2, y2] = range.slice(1).map(Number) as [number, number, number, number, number, number];
    if (validDate(y1, m1, d1) && validDate(y2, m2, d2) && iso(y1, m1, d1) <= iso(y2, m2, d2)) {
      return { revenueCode: code, periodFrom: iso(y1, m1, d1), periodTo: iso(y2, m2, d2) };
    }
  }
  const slip = SLIP_RANGE.exec(raw)?.slice(1).map(Number) as [number, number, number, number, number, number] | undefined;
  if (slip) {
    const [d1, m1, sy1, d2, m2, sy2] = slip;
    const [y1, y2] = [sy1 < 100 ? 2000 + sy1 : sy1, sy2 < 100 ? 2000 + sy2 : sy2];
    if (validDate(y1, m1, d1) && validDate(y2, m2, d2) && d1 === 1 && d2 === lastDay(y2, m2) && iso(y1, m1, d1) <= iso(y2, m2, d2)) {
      return { revenueCode: code, periodFrom: iso(y1, m1, d1), periodTo: iso(y2, m2, d2) };
    }
  }
  const words = ` ${normalizeName(raw)} `;
  for (const [re, m] of MONTH_NAMES) {
    const hit = new RegExp(`${re.source}\\w*\\s+(20\\d{2})\\b`).exec(words);
    if (hit) {
      const y = Number(hit[hit.length - 1]);
      return { revenueCode: code, periodFrom: iso(y, m, 1), periodTo: iso(y, m, lastDay(y, m)) };
    }
  }
  const mn = MONTH_NUMBER.exec(raw);
  if (mn) {
    const [m, y] = [Number(mn[1]), Number(mn[2])];
    return { revenueCode: code, periodFrom: iso(y, m, 1), periodTo: iso(y, m, lastDay(y, m)) };
  }
  return { revenueCode: code, periodFrom: null, periodTo: null };
}

/**
 * The facts of one bank line: what is stored on it (a parser's, or read at import) wins field by field, the rest is read
 * from the text. A month named without a year ("Uplata doprinosa za novembar") is the latest such month up to the payment,
 * and only within the lookback; anything older is not guessed.
 */
export function readLineFacts(
  line: { description: string; reference: string | null; postedAt: string }, stored?: PaymentFacts | null,
): PaymentFacts {
  const read = readPaymentFacts(line.description, line.reference);
  const revenueCode = stored?.revenueCode ?? read.revenueCode;
  if (stored?.periodFrom) return { revenueCode, periodFrom: stored.periodFrom, periodTo: stored.periodTo };
  if (read.periodFrom) return { ...read, revenueCode };
  const words = ` ${normalizeName([line.description, line.reference].filter(Boolean).join(' '))} `;
  const named = MONTH_NAMES.filter(([re]) => new RegExp(`\\bza (?:mjesec )?${re.source.replace(/^\\b/, '')}`).test(words));
  // "za oktobar i novembar" names two: not one month, so not a period either.
  if (named.length !== 1 || MONTH_NAMES.filter(([re]) => re.test(words)).length !== 1) return { ...read, revenueCode };
  const month = named[0]![1];
  const paid = line.postedAt.slice(0, 7);
  for (let back = 0; back <= PUBLIC_REVENUE_CONFIG.lookbackMonths; back++) {
    const [y, m] = monthsBack(paid, back).split('-').map(Number) as [number, number];
    if (m === month) return { revenueCode, periodFrom: iso(y, m, 1), periodTo: iso(y, m, lastDay(y, m)) };
  }
  return { ...read, revenueCode };
}

/** The payee is the public revenue account by its name on the statement ("RACUN JAVNIH PRIHODA RS"), whatever its number. */
const isPublicPayee = (name: string | null | undefined): boolean => /\bjavnih prihoda\b/.test(normalizeName(name ?? ''));

/** Kind from the words of a payment to the public revenue account. Other taxes and mixed texts say nothing. */
function kindFromWords(text: string | null | undefined): ExpectedKind | null {
  const words = normalizeName(text ?? '');
  const contributions = /\bdoprinos/.test(words);
  const tax = /\bporez/.test(words);
  if (contributions === tax || /\bpdv\b|dodat\w* vrijednost|imovin|nepokretnost/.test(words)) return null;
  return contributions ? 'CONTRIBUTIONS' : 'INCOME_TAX';
}

/** Kind from the revenue code (`rs.revenue_code_kinds`): 712 contributions, 713 income tax, 714-716 other public revenue. */
export function publicKindOf(code: string | null | undefined): PublicKind | null {
  const c = (code ?? '').replace(/\D/g, '').replace(/^0{4}(?=71)/, '');
  if (!/^71[2-6]\d{3}$/.test(c)) return null;
  return c.startsWith('712') ? 'CONTRIBUTIONS' : c.startsWith('713') ? 'INCOME_TAX' : 'OTHER_PUBLIC_REVENUE';
}

/** The months (`YYYY-MM`) a period touches, in order; at most 12. */
export function periodMonths(from: string | null, to: string | null): string[] {
  if (!from || !to || to < from) return [];
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number) as [number, number];
  const end = to.slice(0, 7);
  while (out.length < 12) {
    const key = `${y}-${pad(m)}`;
    out.push(key);
    if (key >= end) break;
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

const monthsBack = (month: string, n: number): string => {
  let [y, m] = month.split('-').map(Number) as [number, number];
  m -= n;
  while (m < 1) { m += 12; y--; }
  return `${y}-${pad(m)}`;
};

/* ---------------- matching ---------------- */

export type PublicLine = {
  /** Paid amount, positive, BAM. */
  amount: string;
  counterpartyAccount: string | null;
  counterpartyName?: string | null;
  /** Description and reference: they name the kind when there is no revenue code. */
  text?: string | null;
  /** Bank date `YYYY-MM-DD`. */
  postedAt: string;
  facts: PaymentFacts;
};
export type PublicContext = {
  expected: readonly ExpectedPayment[];
  /** Normalized treasury accounts (the SP's public revenue account and `rs.treasury_accounts`). */
  treasuryAccounts: ReadonlySet<string>;
  lookbackMonths?: number;
};

const pay = (e: ExpectedPayment, amount: string): ObligationAllocation => ({ obligationId: e.id, kind: e.kind, period: e.period, amount, claim: false });
const claim = (e: ExpectedPayment): ObligationAllocation => ({ obligationId: e.id, kind: e.kind, period: e.period, amount: e.claimable, claim: true });
const hasOpen = (e: ExpectedPayment): boolean => dec(e.open).gt(PUBLIC_REVENUE_CONFIG.tolerance);
const hasClaim = (e: ExpectedPayment): boolean => dec(e.claimable).gt(0);

/** The exact reading of one obligation: its open amount, else its unclaimed manual payment. */
function exact(e: ExpectedPayment, amount: string): ObligationAllocation | undefined {
  if (hasOpen(e) && near(amount, e.open)) return pay(e, e.open);
  if (hasClaim(e) && near(amount, e.claimable)) return claim(e);
  return undefined;
}

/**
 * The public revenue reading of an outflow (business 12.3.2), or `undefined` when nothing marks it as public revenue.
 * A line with a revenue code is never left to the plain-expense path: with no fitting obligation it becomes a question.
 * Other public revenue (714-716, fees) is not an obligation here and falls through to the normal outflow scoring.
 */
export function readPublicRevenue(line: PublicLine, ctx: PublicContext): PublicReading | undefined {
  const codeKind = publicKindOf(line.facts.revenueCode);
  const account = (line.counterpartyAccount ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  const treasury = account !== '' && ctx.treasuryAccounts.has(account);
  if (codeKind === 'OTHER_PUBLIC_REVENUE') return undefined;
  const publicPayee = treasury || isPublicPayee(line.counterpartyName);
  if (!codeKind && !publicPayee) return undefined;
  // Many slips reach the statement without the code: then the payee and the words "doprinosi" or "porez" say the kind.
  const kind = codeKind ?? kindFromWords(line.text);

  const amount = line.amount.replace('-', '');
  const pool = ctx.expected.filter((e) => !kind || e.kind === kind);
  const codeEvidence: Evidence[] = codeKind ? [{ code: 'REVENUE_CODE', params: { code: line.facts.revenueCode! } }]
    : kind ? [{ code: kind === 'CONTRIBUTIONS' ? 'CONTRIBUTIONS_IN_TEXT' : 'INCOME_TAX_IN_TEXT' }] : [];
  const months = periodMonths(line.facts.periodFrom, line.facts.periodTo);
  const candidates: PublicCandidate[] = [];
  const add = (c: PublicCandidate): void => {
    const key = c.allocations.map((a) => `${a.obligationId}:${a.claim}`).join(',');
    if (!candidates.some((x) => x.allocations.map((a) => `${a.obligationId}:${a.claim}`).join(',') === key)) candidates.push(c);
  };
  const lookbackFrom = monthsBack(line.postedAt.slice(0, 7), ctx.lookbackMonths ?? PUBLIC_REVENUE_CONFIG.lookbackMonths);
  const recent = pool.filter((e) => e.period >= lookbackFrom && e.period <= line.postedAt.slice(0, 7)).sort((a, b) => b.period.localeCompare(a.period));
  /** Other months of the kind that the amount fits exactly ("pogrešan period"). */
  const otherMonths = (except: readonly string[], score: number): void => {
    for (const e of recent) {
      if (except.includes(e.period)) continue;
      const a = exact(e, amount);
      if (a) add({ allocations: [a], score, certain: false, evidence: [...codeEvidence, { code: 'OTHER_PERIOD', params: { period: showPeriod(e.period) } }, { code: 'AMOUNT_EQUALS_OBLIGATION' }] });
    }
  };

  if (kind && months.length > 0) {
    const periodEvidence: Evidence = { code: 'PERIOD_IN_TEXT', params: { from: showDate(line.facts.periodFrom!), to: showDate(line.facts.periodTo!) } };
    const inPeriod = months.map((m) => pool.find((e) => e.period === m));
    if (months.length === 1) {
      const e = inPeriod[0];
      const fit = e ? exact(e, amount) : undefined;
      if (e && fit) {
        // OUT-C1 (or OUT-C1a: the payee and the words instead of the code), or item 6 (claims a manual payment).
        add({ allocations: [fit], score: 100, certain: true, evidence: [...codeEvidence, periodEvidence, { code: fit.claim ? 'CLAIMS_MANUAL_PAYMENT' : 'AMOUNT_EQUALS_OBLIGATION' }] });
        return { kind, candidates };
      }
      if (e && hasOpen(e)) {
        // "Uplaćeno X, obaveza Y": partial payment or overpayment of the stated month.
        const less = dec(amount).lt(e.open);
        add({
          allocations: [pay(e, r2(dec(amount)))], score: 80, certain: false,
          evidence: [...codeEvidence, periodEvidence, { code: less ? 'AMOUNT_LESS_THAN_OBLIGATION' : 'AMOUNT_MORE_THAN_OBLIGATION', params: { paid: r2(dec(amount)), open: e.open } }],
        });
      }
      otherMonths(months, 70);
      if (!e) for (const c of candidates) c.evidence.unshift({ code: 'NO_OBLIGATION_FOR_PERIOD', params: { period: showPeriod(months[0]!) } });
      return { kind, candidates };
    }
    // OUT-C3: several months, the amount equal to the sum of what is open in them.
    const all = inPeriod.filter((e): e is ExpectedPayment => !!e && hasOpen(e));
    const sum = all.reduce((s, e) => s.plus(e.open), dec('0'));
    if (all.length === months.length && near(amount, r2(sum))) {
      add({ allocations: all.map((e) => pay(e, e.open)), score: 100, certain: true, evidence: [...codeEvidence, periodEvidence, { code: 'MULTI_MONTH_PERIOD', params: { count: String(all.length) } }] });
      return { kind, candidates };
    }
    otherMonths([], 65);
    return { kind, candidates };
  }

  // No period in the text (item 3), or no revenue code but a treasury account (item 4): exact amounts in the last months.
  const fits = recent.flatMap((e) => {
    const a = exact(e, amount);
    return a ? [a] : [];
  });
  const lookbackEvidence: Evidence = { code: 'NO_PERIOD_LOOKBACK', params: { months: String(ctx.lookbackMonths ?? PUBLIC_REVENUE_CONFIG.lookbackMonths) } };
  const treasuryEvidence: Evidence[] = publicPayee ? [{ code: 'TREASURY_ACCOUNT' }] : [];
  if (fits.length === 1) {
    const a = fits[0]!;
    // OUT-C4: revenue code + treasury account + one exact candidate. Without the code it is HIGH at most.
    const certain = !!codeKind && treasury;
    add({
      allocations: [a], score: certain ? 100 : codeKind ? 88 : 85, certain,
      evidence: [...codeEvidence, ...treasuryEvidence, lookbackEvidence, { code: a.claim ? 'CLAIMS_MANUAL_PAYMENT' : 'AMOUNT_EQUALS_OBLIGATION' }, { code: 'OTHER_PERIOD', params: { period: showPeriod(a.period) } }],
    });
    return { kind, candidates };
  }
  for (const a of fits) {
    add({ allocations: [a], score: 65, certain: false, evidence: [...codeEvidence, ...treasuryEvidence, lookbackEvidence, { code: 'OTHER_PERIOD', params: { period: showPeriod(a.period) } }, { code: 'AMOUNT_EQUALS_OBLIGATION' }] });
  }
  if (fits.length === 0 && kind) {
    // Nothing fits exactly: the most recent open month of the kind, as a partial payment or an overpayment.
    const e = recent.find(hasOpen);
    if (e) {
      add({
        allocations: [pay(e, r2(dec(amount)))], score: 60, certain: false,
        evidence: [...codeEvidence, ...treasuryEvidence, { code: 'OTHER_PERIOD', params: { period: showPeriod(e.period) } },
          { code: dec(amount).lt(e.open) ? 'AMOUNT_LESS_THAN_OBLIGATION' : 'AMOUNT_MORE_THAN_OBLIGATION', params: { paid: r2(dec(amount)), open: e.open } }],
      });
    }
  }
  // A treasury account alone with nothing that fits says too little: the line goes the normal outflow way.
  if (!kind && candidates.length === 0) return undefined;
  return { kind, candidates };
}

/**
 * OUT-C2: several contribution lines of one statement for one month whose sum equals that month's open contributions
 * (± `groupTolerance`). Each line pays its own amount; the last one takes the rounding difference so the obligation
 * closes exactly. Returns the allocation of every grouped line by line id.
 */
export function groupContributions(
  lines: readonly { id: string; amount: string; period: string; groupKey: string }[],
  expected: readonly ExpectedPayment[],
): Map<string, ObligationAllocation> {
  const out = new Map<string, ObligationAllocation>();
  const groups = new Map<string, { id: string; amount: string; period: string }[]>();
  for (const l of lines) groups.set(`${l.groupKey}|${l.period}`, [...(groups.get(`${l.groupKey}|${l.period}`) ?? []), l]);
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const e = expected.find((x) => x.kind === 'CONTRIBUTIONS' && x.period === group[0]!.period && hasOpen(x));
    if (!e) continue;
    const sum = group.reduce((s, l) => s.plus(l.amount.replace('-', '')), dec('0'));
    if (!near(r2(sum), e.open, PUBLIC_REVENUE_CONFIG.groupTolerance)) continue;
    const diff = dec(e.open).minus(sum);
    group.forEach((l, i) => {
      const own = dec(l.amount.replace('-', ''));
      out.set(l.id, pay(e, r2(i === group.length - 1 ? own.plus(diff) : own)));
    });
  }
  return out;
}

/** Takes allocations already promised (decided lines, earlier lines of the same run) out of the expected payments. */
export function reserveExpected(expected: readonly ExpectedPayment[], taken: readonly ObligationAllocation[]): ExpectedPayment[] {
  return expected.map((e) => {
    let open = dec(e.open);
    let claimable = dec(e.claimable);
    for (const a of taken) {
      if (a.obligationId !== e.id) continue;
      if (a.claim) claimable = claimable.minus(a.amount);
      else open = open.minus(a.amount);
    }
    return { ...e, open: r2(Decimal.max(open, 0)), claimable: r2(Decimal.max(claimable, 0)) };
  });
}
