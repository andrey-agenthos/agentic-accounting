import { CALCULATOR_KINDS, calculatorsFor, CONTRIBUTION_ACTIVITIES, type CalculateInput, type CalculateOutput, type CalculatorKind } from '@sp/contracts';
import { currencyLabel, formatMonth } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import {
  CalculatorLayout, CalculatorShareBar, CalculatorTabsList, Field, Input, MoneyInput, Money, Percent, ResultEmpty, ResultHeadline, ResultRows,
  Select, Tabs, TabsContent, cn, type CalculatorTabGroups,
} from '@sp/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, CalendarRange, Gauge, Landmark, Layers, Percent as PercentIcon, PiggyBank, Receipt, Scale, Warehouse, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { calculate, fetchCalculatorConfig, fetchCalculatorContext, fetchTaxSummary } from '@/api';
import { errorText } from '@/shared/error-text';

type Kind = CalculateInput['kind'];
type Result<K extends Kind> = Extract<CalculateOutput, { kind: K }>;
type Activity = (typeof CONTRIBUTION_ACTIVITIES)[number];

const CURRENCY = currencyLabel('BAM');
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
/** Sample inputs (as in the previous app) so every tab opens with a result; an SP's own collected income replaces the income. */
const SAMPLE = {
  income: '48320', planned: '5000', expenses: '2140',
  // Bigger-SP tabs (20.4): recognised expenses, the PDV worked example of 26.5.5 and the asset of AC-26.6.
  book_expenses: '20000', vat_amount: '1000', vat_output: '1700', vat_input: '340', asset_value: '6000', asset_life: 5,
} as const;

/**
 * "48.320,50", "48 320,50" and "48320.50" all mean the same amount. Returns the contract's decimal
 * string, '' for an empty field and null when the text is not an amount.
 */
function parseAmount(raw: string): string | null {
  let v = raw.replace(/[\s ]/g, '');
  if (!v) return '';
  if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, '');
  return /^\d{1,12}(\.\d{1,2})?$/.test(v) ? v : null;
}

/** Like `parseAmount`, with an optional leading minus (a PDV correction can go either way). */
function parseSignedAmount(raw: string): string | null {
  const v = raw.replace(/[\s ]/g, '');
  const negative = v.startsWith('-');
  const rest = parseAmount(negative ? v.slice(1) : v);
  if (rest === null || (negative && rest === '')) return null;
  return negative ? `-${rest}` : rest;
}

/** "−1.865,60" → "1865.60": the panel states which way a difference goes in words, so the figure is shown without a sign. */
const abs = (amount: string) => amount.replace(/^-/, '');

/** Debounces a string; callers serialize their input so a new object with the same values is not a change. */
function useDebounced(value: string, ms = 250): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Recalculates as the inputs change (debounced); keeps the previous result on screen while the next one loads. */
function useLiveCalc<K extends Kind>(input: Extract<CalculateInput, { kind: K }> | null) {
  const key = input ? JSON.stringify(input) : '';
  const debounced = useDebounced(key);
  const q = useQuery({
    queryKey: ['calculators', 'calculate', debounced],
    queryFn: () => calculate(JSON.parse(debounced) as CalculateInput),
    enabled: !!debounced,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });
  return { result: (input ? q.data : undefined) as Result<K> | undefined, busy: !!input && (q.isFetching || key !== debounced), error: q.error };
}

function AmountField({ label, hint, optional, signed, value, onChange }: { label: string; hint?: string; optional?: boolean; signed?: boolean; value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  const invalid = (signed ? parseSignedAmount(value) : parseAmount(value)) === null;
  return (
    <Field
      label={optional ? <>{label} <span className="font-normal text-fg-faint">({t('calculators.optional')})</span></> : label}
      hint={hint}
      error={invalid ? t('calculators.invalid_amount') : undefined}
    >
      <MoneyInput suffix={CURRENCY} placeholder="0,00" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined} />
    </Field>
  );
}

function ActivityField({ value, onChange }: { value: Activity; onChange: (v: Activity) => void }) {
  const { t } = useI18n();
  return (
    <Field label={t('calculators.activity')}>
      <Select value={value} onValueChange={(v) => onChange(v as Activity)} options={CONTRIBUTION_ACTIVITIES.map((a) => ({ value: a, label: t(`calculators.activity.${a}` as MessageKey) }))} />
    </Field>
  );
}

function YearField({ value, years, onChange }: { value: number; years: number[]; onChange: (v: number) => void }) {
  const { t } = useI18n();
  return <Field label={t('calculators.year')}><Select value={String(value)} onValueChange={(v) => onChange(Number(v))} options={years.map((y) => ({ value: String(y), label: String(y) }))} /></Field>;
}

/** The panel body: the result, the API error, or what to enter first. */
function Panel<T>({ result, error, empty, children }: { result: T | undefined; error: unknown; empty: ReactNode; children: (r: T) => ReactNode }) {
  const { t } = useI18n();
  if (error) return <ResultEmpty>{errorText(t, error)}</ResultEmpty>;
  if (!result) return <ResultEmpty>{empty}</ResultEmpty>;
  return <div className="flex flex-col gap-6">{children(result)}</div>;
}

const big = (amount: string) => <Money amount={amount} className="[&>span]:text-[0.4em]" />;
const orNa = (amount: string | null, na: string) => (amount ? <Money amount={amount} /> : na);

type Shared = {
  income: string; setIncome: (v: string) => void;
  activity: Activity; setActivity: (v: Activity) => void;
  year: number; setYear: (v: number) => void;
  years: number[];
  /** Recognised expenses, shared by the comparison and the profit tax (an SP keeping books: its KR column 14). */
  bookExpenses: string; setBookExpenses: (v: string) => void;
  /** The SP's own figures for the profit-tax tab, when known. */
  standard: { through_month: number; advances_paid: string } | null;
  month: number;
};

function LimitTab({ s }: { s: Shared }) {
  const { t } = useI18n();
  const [planned, setPlanned] = useState<string>(SAMPLE.planned);
  const collected = parseAmount(s.income);
  const extra = parseAmount(planned);
  const input = collected && extra !== null ? { kind: 'limit' as const, collected, ...(extra ? { planned: extra } : {}) } : null;
  const { result, busy, error } = useLiveCalc<'limit'>(input);
  const na = t('calculators.tax_na');
  return (
    <CalculatorLayout
      busy={busy}
      form={<>
        <AmountField label={t('calculators.collected')} hint={t('calculators.collected_hint')} value={s.income} onChange={s.setIncome} />
        <AmountField label={t('calculators.planned')} hint={t('calculators.planned_hint')} optional value={planned} onChange={setPlanned} />
      </>}
      result={
        <Panel result={result} error={error} empty={t('calculators.empty_income')}>
          {(r) => <>
            <div className="flex flex-col gap-3">
              <ResultHeadline label={t('calculators.limit_used')} value={<Percent value={Number(r.used_share) * 100} />} />
              <CalculatorShareBar share={Number(r.used_share)} />
              {r.over_limit ? <p className="text-[13.5px] text-st-danger">{t('calculators.over_limit')}</p> : r.warn ? <p className="text-[13.5px] text-st-warning">{t('calculators.near_limit')}</p> : null}
            </div>
            <ResultRows rows={[
              { key: 'tax', label: t('calculators.tax_now'), value: orNa(r.tax_now, na), emphasis: true },
              { key: 'limit', label: t('calculators.limit'), value: <Money amount={r.limit} /> },
              { key: 'remaining', label: t('calculators.remaining'), value: <Money amount={r.remaining} /> },
            ]} />
            {r.after ? (
              <div className="flex flex-col gap-2">
                <p className="text-[12px] font-semibold uppercase tracking-wide text-fg-faint">{t('calculators.after_planned')}</p>
                <ResultRows rows={[
                  { key: 'total', label: t('calculators.after_total'), value: <Money amount={r.after.total} /> },
                  { key: 'tax', label: t('calculators.after_tax'), value: orNa(r.after.tax, na) },
                  { key: 'extra', label: t('calculators.extra_tax'), value: orNa(r.after.extra_tax, na), emphasis: true },
                  { key: 'remaining', label: t('calculators.remaining'), value: <Money amount={r.after.remaining} /> },
                ]} />
              </div>
            ) : null}
          </>}
        </Panel>
      }
    />
  );
}

function ContributionsTab({ s }: { s: Shared }) {
  const { t } = useI18n();
  const [months, setMonths] = useState(12);
  const { result, busy, error } = useLiveCalc<'contributions'>({ kind: 'contributions', activity: s.activity, year: s.year, months });
  return (
    <CalculatorLayout
      busy={busy}
      form={<>
        <ActivityField value={s.activity} onChange={s.setActivity} />
        <div className="grid gap-4 sm:grid-cols-2">
          <YearField value={s.year} years={s.years} onChange={s.setYear} />
          <Field label={t('calculators.months')}><Select value={String(months)} onValueChange={(v) => setMonths(Number(v))} options={MONTHS.map((m) => ({ value: String(m), label: String(m) }))} /></Field>
        </div>
        {result ? <p className="text-[12.5px] text-fg-muted">{t('calculators.base_note', { year: result.reference_year })}</p> : null}
      </>}
      result={
        <Panel result={result} error={error} empty={null}>
          {(r) => <>
            <ResultHeadline label={t('calculators.monthly_total')} value={big(r.monthly_total)} />
            <ResultRows rows={[
              { key: 'salary', label: t('calculators.salary', { year: r.reference_year }), value: <Money amount={r.salary} /> },
              { key: 'base', label: t('calculators.base'), value: <Money amount={r.base} /> },
              ...r.lines.map((l) => ({
                key: l.code,
                label: <>{t(`calculators.line.${l.code}` as MessageKey)} <Percent className="text-fg-faint" value={Number(l.rate) * 100} decimals={1} /></>,
                value: <Money amount={l.amount} />,
              })),
              { key: 'total', label: t('calculators.total_months', { months: r.months }), value: <Money amount={r.total} />, emphasis: true },
            ]} />
          </>}
        </Panel>
      }
    />
  );
}

function NetTab({ s }: { s: Shared }) {
  const { t, locale } = useI18n();
  const [expenses, setExpenses] = useState<string>(SAMPLE.expenses);
  const [start, setStart] = useState(1);
  const [end, setEnd] = useState(12);
  const income = parseAmount(s.income);
  const exp = parseAmount(expenses);
  const input = income && exp !== null && end >= start
    ? { kind: 'net' as const, income, start_month: start, end_month: end, activity: s.activity, year: s.year, ...(exp ? { expenses: exp } : {}) }
    : null;
  const { result, busy, error } = useLiveCalc<'net'>(input);
  const months = MONTHS.map((m) => ({ value: String(m), label: formatMonth(s.year, m, locale) }));
  const na = t('calculators.tax_na');
  return (
    <CalculatorLayout
      busy={busy}
      form={<>
        <AmountField label={t('calculators.income')} hint={t('calculators.collected_hint')} value={s.income} onChange={s.setIncome} />
        <AmountField label={t('calculators.expenses')} hint={t('calculators.expenses_hint')} optional value={expenses} onChange={setExpenses} />
        <div className="grid gap-4 sm:grid-cols-2">
          <ActivityField value={s.activity} onChange={s.setActivity} />
          <YearField value={s.year} years={s.years} onChange={s.setYear} />
          <Field label={t('calculators.start_month')}><Select value={String(start)} onValueChange={(v) => setStart(Number(v))} options={months} /></Field>
          <Field label={t('calculators.end_month')}><Select value={String(end)} onValueChange={(v) => setEnd(Number(v))} options={months} /></Field>
        </div>
      </>}
      result={
        <Panel result={result} error={error} empty={t('calculators.empty_income')}>
          {(r) => <>
            <ResultHeadline label={t('calculators.net_estimate')} value={r.net ? <>≈ {big(r.net)}</> : na} sub={t('calculators.net_estimate_sub')} />
            {r.over_limit ? <p className="text-[13.5px] text-st-danger">{t('calculators.over_limit')}</p> : null}
            <ResultRows rows={[
              { key: 'income', label: t('calculators.income'), value: <Money amount={r.income} /> },
              { key: 'tax', label: t('calculators.tax'), value: orNa(r.tax, na) },
              { key: 'contrib', label: t('calculators.contributions', { months: r.contribution_months }), value: <Money amount={r.contributions} /> },
              r.expenses !== '0.00' && { key: 'expenses', label: t('calculators.expenses'), value: <Money amount={r.expenses} /> },
            ]} />
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between text-[13px] text-fg-muted"><span>{t('calculators.limit_share')}</span><Percent value={Number(r.limit_share) * 100} /></div>
              <CalculatorShareBar share={Number(r.limit_share)} />
            </div>
          </>}
        </Panel>
      }
    />
  );
}

function BracketsTab({ s }: { s: Shared }) {
  const { t } = useI18n();
  const income = parseAmount(s.income);
  const { result, busy, error } = useLiveCalc<'brackets'>(income ? { kind: 'brackets', income } : null);
  const na = t('calculators.tax_na');
  return (
    <CalculatorLayout
      busy={busy}
      form={<AmountField label={t('calculators.income')} hint={t('calculators.collected_hint')} value={s.income} onChange={s.setIncome} />}
      result={
        <Panel result={result} error={error} empty={t('calculators.empty_income')}>
          {(r) => {
            const mine = r.rows.find((x) => x.applicable);
            return <>
              <ResultHeadline
                label={t('calculators.tax_result')}
                value={r.tax ? big(r.tax) : na}
                sub={mine ? <>{t('calculators.your_bracket')}: <Money amount={mine.from} /> – <Money amount={mine.to} /></> : undefined}
              />
              {r.over_limit ? <p className="text-[13.5px] text-st-danger">{t('calculators.over_limit')}</p> : null}
              <dl className="border-t border-line">
                <div className="grid grid-cols-[1fr_1fr_auto] gap-3 py-2 text-[12px] font-medium text-fg-faint">
                  <dt>{t('calculators.bracket_from')}</dt><dt className="text-right">{t('calculators.bracket_to')}</dt><dt className="w-24 text-right">{t('calculators.bracket_tax')}</dt>
                </div>
                {r.rows.map((x) => (
                  <div key={x.from} className={cn('-mx-3 grid grid-cols-[1fr_1fr_auto] gap-3 rounded-md px-3 py-2 text-[13.5px]', x.applicable ? 'bg-accent-soft text-fg' : 'text-fg-muted')}>
                    <dd><Money amount={x.from} /></dd>
                    <dd className="text-right"><Money amount={x.to} /></dd>
                    <dd className="w-24 text-right">{x.kind === 'FIXED' && x.fixed ? <Money amount={x.fixed} /> : x.rate ? <Percent value={Number(x.rate) * 100} /> : null}</dd>
                  </div>
                ))}
              </dl>
            </>;
          }}
        </Panel>
      }
    />
  );
}

function CompareTab({ s }: { s: Shared }) {
  const { t } = useI18n();
  const income = parseAmount(s.income);
  const expenses = parseAmount(s.bookExpenses);
  const input = income && expenses !== null ? { kind: 'compare' as const, income, expenses: expenses || '0' } : null;
  const { result, busy, error } = useLiveCalc<'compare'>(input);
  return (
    <CalculatorLayout
      busy={busy}
      form={<>
        <AmountField label={t('calculators.income_year')} hint={t('calculators.income_year_hint')} value={s.income} onChange={s.setIncome} />
        <AmountField label={t('calculators.book_expenses')} hint={t('calculators.book_expenses_hint')} value={s.bookExpenses} onChange={s.setBookExpenses} />
        <p className="text-[12.5px] text-fg-muted">{t('calculators.compare_note')}</p>
      </>}
      result={
        <Panel result={result} error={error} empty={t('calculators.empty_income')}>
          {(r) => <>
            <ResultHeadline
              label={t(`calculators.compare_better.${r.better}` as MessageKey)}
              value={r.difference && r.better !== 'EQUAL' ? big(abs(r.difference)) : big('0.00')}
              sub={r.small_available ? t('calculators.compare_better_sub') : t('calculators.compare_only_books')}
            />
            <ResultRows rows={[
              { key: 'small', label: t('calculators.small_tax'), value: orNa(r.small_tax, t('calculators.tax_na')) },
              { key: 'standard', label: <>{t('calculators.standard_tax')} <Percent className="text-fg-faint" value={Number(r.standard_rate) * 100} /></>, value: <Money amount={r.standard_tax} /> },
              { key: 'profit', label: t('calculators.profit'), value: <Money amount={r.profit} /> },
              { key: 'share', label: t('calculators.expense_share'), value: <Percent value={Number(r.expense_share) * 100} /> },
              r.break_even_expenses !== null && {
                key: 'break_even', emphasis: true,
                label: <>{t('calculators.break_even')} {r.break_even_share !== null ? <Percent className="text-fg-faint" value={Number(r.break_even_share) * 100} /> : null}</>,
                value: <Money amount={r.break_even_expenses} />,
              },
            ]} />
            {r.break_even_expenses !== null ? <p className="text-[12.5px] text-fg-muted">{t('calculators.break_even_hint')}</p> : null}
          </>}
        </Panel>
      }
    />
  );
}

function ProfitTaxTab({ s }: { s: Shared }) {
  const { t, locale } = useI18n();
  const [through, setThrough] = useState(s.standard?.through_month ?? s.month);
  const [advances, setAdvances] = useState(s.standard?.advances_paid ?? '');
  const income = parseAmount(s.income);
  const expenses = parseAmount(s.bookExpenses);
  const paid = parseAmount(advances);
  const input = income && expenses !== null && paid !== null
    ? { kind: 'profit_tax' as const, income, expenses: expenses || '0', through_month: through, ...(paid ? { advances_paid: paid } : {}) }
    : null;
  const { result, busy, error } = useLiveCalc<'profit_tax'>(input);
  const months = MONTHS.map((m) => ({ value: String(m), label: formatMonth(s.year, m, locale) }));
  return (
    <CalculatorLayout
      busy={busy}
      form={<>
        <AmountField label={t('calculators.income')} hint={t('calculators.income_books_hint')} value={s.income} onChange={s.setIncome} />
        <AmountField label={t('calculators.book_expenses')} hint={t('calculators.book_expenses_hint')} value={s.bookExpenses} onChange={s.setBookExpenses} />
        <Field label={t('calculators.through_month')} hint={t('calculators.through_month_hint')}>
          <Select value={String(through)} onValueChange={(v) => setThrough(Number(v))} options={months} />
        </Field>
        <AmountField label={t('calculators.advances_paid')} optional value={advances} onChange={setAdvances} />
      </>}
      result={
        <Panel result={result} error={error} empty={t('calculators.empty_income')}>
          {(r) => {
            const owing = !r.balance.startsWith('-');
            return <>
              <ResultHeadline label={t('calculators.projected_tax')} value={<>≈ {big(r.projected_tax)}</>} sub={t('calculators.projected_tax_sub', { rate: Number(r.rate) * 100 })} />
              <ResultRows rows={[
                { key: 'profit', label: t('calculators.profit_to_date'), value: <Money amount={r.profit} /> },
                { key: 'tax', label: t('calculators.tax_to_date'), value: <Money amount={r.tax_to_date} /> },
                { key: 'projected', label: t('calculators.projected_profit'), value: <Money amount={r.projected_profit} /> },
                { key: 'paid', label: t('calculators.advances_paid'), value: <Money amount={r.advances_paid} /> },
                { key: 'balance', emphasis: true, label: t(owing ? 'calculators.balance_owed' : 'calculators.balance_over'), value: <Money amount={abs(r.balance)} /> },
                r.suggested_advance !== null && { key: 'suggested', label: t('calculators.suggested_advance', { months: 12 - r.through_month }), value: <Money amount={r.suggested_advance} /> },
                { key: 'next', label: t('calculators.next_year_advance'), value: <Money amount={r.next_year_advance} /> },
              ]} />
            </>;
          }}
        </Panel>
      }
    />
  );
}

function VatAmountTab() {
  const { t } = useI18n();
  const [amount, setAmount] = useState<string>(SAMPLE.vat_amount);
  const [from, setFrom] = useState<'NET' | 'GROSS'>('NET');
  const value = parseAmount(amount);
  const { result, busy, error } = useLiveCalc<'vat_amount'>(value ? { kind: 'vat_amount', amount: value, from } : null);
  return (
    <CalculatorLayout
      busy={busy}
      form={<>
        <Field label={t('calculators.vat_from')}>
          <Select value={from} onValueChange={(v) => setFrom(v as 'NET' | 'GROSS')} options={(['NET', 'GROSS'] as const).map((x) => ({ value: x, label: t(`calculators.vat_from.${x}` as MessageKey) }))} />
        </Field>
        <AmountField label={t('calculators.amount')} value={amount} onChange={setAmount} />
      </>}
      result={
        <Panel result={result} error={error} empty={t('calculators.empty_amount')}>
          {(r) => <>
            <ResultHeadline label={t(from === 'NET' ? 'calculators.gross' : 'calculators.net_amount')} value={big(from === 'NET' ? r.gross : r.net)} />
            <ResultRows rows={[
              { key: 'net', label: t('calculators.net_amount'), value: <Money amount={r.net} /> },
              { key: 'vat', label: <>{t('calculators.vat')} <Percent className="text-fg-faint" value={Number(r.rate) * 100} /></>, value: <Money amount={r.vat} />, emphasis: true },
              { key: 'gross', label: t('calculators.gross'), value: <Money amount={r.gross} /> },
            ]} />
          </>}
        </Panel>
      }
    />
  );
}

function VatMonthTab() {
  const { t } = useI18n();
  const [output, setOutput] = useState<string>(SAMPLE.vat_output);
  const [inputVat, setInputVat] = useState<string>(SAMPLE.vat_input);
  const [adjustment, setAdjustment] = useState('');
  const [creditIn, setCreditIn] = useState('');
  const o = parseAmount(output), i = parseAmount(inputVat), a = parseSignedAmount(adjustment), c = parseAmount(creditIn);
  const input = o !== null && i !== null && a !== null && c !== null && (o || i)
    ? { kind: 'vat_month' as const, output: o || '0', input: i || '0', ...(a ? { adjustment: a } : {}), ...(c ? { credit_in: c } : {}) }
    : null;
  const { result, busy, error } = useLiveCalc<'vat_month'>(input);
  return (
    <CalculatorLayout
      busy={busy}
      form={<>
        <AmountField label={t('calculators.vat_output')} hint={t('calculators.vat_output_hint')} value={output} onChange={setOutput} />
        <AmountField label={t('calculators.vat_input')} hint={t('calculators.vat_input_hint')} value={inputVat} onChange={setInputVat} />
        <AmountField label={t('calculators.vat_adjustment')} hint={t('calculators.vat_adjustment_hint')} optional signed value={adjustment} onChange={setAdjustment} />
        <AmountField label={t('calculators.vat_credit_in')} optional value={creditIn} onChange={setCreditIn} />
      </>}
      result={
        <Panel result={result} error={error} empty={t('calculators.empty_amount')}>
          {(r) => {
            const owed = r.due !== '0.00';
            return <>
              <ResultHeadline
                label={t(owed ? 'calculators.vat_due' : 'calculators.vat_credit_out')}
                value={big(owed ? r.due : r.credit_out)}
                sub={t(owed ? 'calculators.vat_due_sub' : 'calculators.vat_credit_out_sub')}
              />
              <ResultRows rows={[
                { key: 'output', label: t('calculators.vat_output'), value: <Money amount={r.output} /> },
                { key: 'input', label: t('calculators.vat_input'), value: <Money amount={r.input} /> },
                r.adjustment !== '0.00' && { key: 'adj', label: t('calculators.vat_adjustment'), value: <Money amount={r.adjustment} sign /> },
                r.credit_in !== '0.00' && { key: 'credit', label: t('calculators.vat_credit_in'), value: <Money amount={r.credit_in} /> },
                { key: 'net', label: t('calculators.vat_balance'), value: <Money amount={r.net} />, emphasis: true },
              ]} />
            </>;
          }}
        </Panel>
      }
    />
  );
}

function VatThresholdTab({ s }: { s: Shared }) {
  const { t } = useI18n();
  const [planned, setPlanned] = useState<string>(SAMPLE.planned);
  const collected = parseAmount(s.income);
  const extra = parseAmount(planned);
  const input = collected && extra !== null ? { kind: 'vat_threshold' as const, collected, ...(extra ? { planned: extra } : {}) } : null;
  const { result, busy, error } = useLiveCalc<'vat_threshold'>(input);
  return (
    <CalculatorLayout
      busy={busy}
      form={<>
        <AmountField label={t('calculators.collected')} hint={t('calculators.collected_hint')} value={s.income} onChange={s.setIncome} />
        <AmountField label={t('calculators.planned')} hint={t('calculators.planned_hint')} optional value={planned} onChange={setPlanned} />
        <p className="text-[12.5px] text-fg-muted">{t('calculators.vat_threshold_note')}</p>
      </>}
      result={
        <Panel result={result} error={error} empty={t('calculators.empty_income')}>
          {(r) => <>
            <div className="flex flex-col gap-3">
              <ResultHeadline label={t('calculators.vat_threshold_used')} value={<Percent value={Number(r.used_share) * 100} />} />
              <CalculatorShareBar share={Number(r.used_share)} />
              {r.over ? <p className="text-[13.5px] text-st-danger">{t('calculators.vat_threshold_over')}</p> : r.warn ? <p className="text-[13.5px] text-st-warning">{t('calculators.vat_threshold_near')}</p> : null}
            </div>
            <ResultRows rows={[
              { key: 'threshold', label: t('calculators.vat_threshold'), value: <Money amount={r.threshold} /> },
              { key: 'remaining', label: t('calculators.vat_threshold_remaining'), value: <Money amount={r.remaining} />, emphasis: true },
            ]} />
            {r.after ? (
              <div className="flex flex-col gap-2">
                <p className="text-[12px] font-semibold uppercase tracking-wide text-fg-faint">{t('calculators.after_planned')}</p>
                <ResultRows rows={[
                  { key: 'total', label: t('calculators.after_total'), value: <Money amount={r.after.total} /> },
                  { key: 'share', label: t('calculators.vat_threshold_used'), value: <Percent value={Number(r.after.used_share) * 100} /> },
                  { key: 'remaining', label: t('calculators.vat_threshold_remaining'), value: r.after.over ? t('calculators.vat_threshold_crossed') : <Money amount={r.after.remaining} /> },
                ]} />
              </div>
            ) : null}
          </>}
        </Panel>
      }
    />
  );
}

const LIFE_YEARS = Array.from({ length: 50 }, (_, i) => i + 1);

function DepreciationTab({ s }: { s: Shared }) {
  const { t, locale } = useI18n();
  const [value, setValue] = useState<string>(SAMPLE.asset_value);
  const [month, setMonth] = useState(3);
  const [year, setYear] = useState(s.year);
  const [life, setLife] = useState<number>(SAMPLE.asset_life);
  const [rate, setRate] = useState('');
  const amount = parseAmount(value);
  const rateText = rate.trim().replace(',', '.');
  const rateOk = rateText === '' || (/^\d{1,3}(\.\d{1,2})?$/.test(rateText) && Number(rateText) > 0 && Number(rateText) <= 100);
  const input = amount && rateOk
    ? { kind: 'depreciation' as const, value: amount, acquired_year: year, acquired_month: month, life_years: life, ...(rateText ? { rate_percent: rateText } : {}) }
    : null;
  const { result, busy, error } = useLiveCalc<'depreciation'>(input);
  const years = Array.from({ length: 21 }, (_, i) => s.year - 15 + i).reverse();
  const shown = result?.rows.find((x) => x.year === s.year) ?? result?.rows[0];
  return (
    <CalculatorLayout
      busy={busy}
      form={<>
        <AmountField label={t('calculators.asset_value')} value={value} onChange={setValue} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('calculators.acquired_month')}><Select value={String(month)} onValueChange={(v) => setMonth(Number(v))} options={MONTHS.map((m) => ({ value: String(m), label: formatMonth(year, m, locale) }))} /></Field>
          <Field label={t('calculators.acquired_year')}><Select value={String(year)} onValueChange={(v) => setYear(Number(v))} options={years.map((y) => ({ value: String(y), label: String(y) }))} /></Field>
          <Field label={t('calculators.life_years')}><Select value={String(life)} onValueChange={(v) => setLife(Number(v))} options={LIFE_YEARS.map((y) => ({ value: String(y), label: String(y) }))} /></Field>
          <Field label={<>{t('calculators.rate_percent')} <span className="font-normal text-fg-faint">({t('calculators.optional')})</span></>} error={rateOk ? undefined : t('calculators.err_rate')}>
            <Input inputMode="decimal" placeholder={String(Math.round((100 / life) * 100) / 100).replace('.', ',')} value={rate} onChange={(e) => setRate(e.target.value)} aria-invalid={!rateOk || undefined} />
          </Field>
        </div>
        <p className="text-[12.5px] text-fg-muted">{t('calculators.depreciation_note')}</p>
      </>}
      result={
        <Panel result={result} error={error} empty={t('calculators.empty_amount')}>
          {(r) => <>
            <ResultHeadline
              label={t('calculators.depreciation_for', { year: shown?.year ?? s.year })}
              value={big(shown?.amount ?? '0.00')}
              sub={t('calculators.depreciation_rate', { rate: Number(r.rate_percent) })}
            />
            {r.small_value ? <p className="text-[13.5px] text-st-warning">{t('calculators.small_value', { limit: r.small_value_limit.replace('.', ',') })}</p> : null}
            <dl className="border-t border-line">
              <div className="grid grid-cols-[auto_1fr_1fr_1fr] gap-3 py-2 text-[12px] font-medium text-fg-faint">
                <dt>{t('calculators.year')}</dt><dt className="text-right">{t('calculators.depreciation')}</dt><dt className="text-right">{t('calculators.accumulated')}</dt><dt className="text-right">{t('calculators.written_down')}</dt>
              </div>
              {r.rows.map((x) => (
                <div key={x.year} className={cn('-mx-3 grid grid-cols-[auto_1fr_1fr_1fr] gap-3 rounded-md px-3 py-2 text-[13.5px]', x.year === shown?.year ? 'bg-accent-soft text-fg' : 'text-fg-muted')}>
                  <dd className="font-figures">{x.year}{x.months < 12 ? <span className="ml-1 text-fg-faint">({t('calculators.months_short', { months: x.months })})</span> : null}</dd>
                  <dd className="text-right"><Money amount={x.amount} /></dd>
                  <dd className="text-right"><Money amount={x.accumulated} /></dd>
                  <dd className="text-right"><Money amount={x.remaining} /></dd>
                </div>
              ))}
            </dl>
          </>}
        </Panel>
      }
    />
  );
}

type TabGroup = 'small' | 'all' | 'books' | 'pdv';
const GROUPS: { key: TabGroup; label: MessageKey }[] = [
  { key: 'small', label: 'calculators.group_small' },
  { key: 'all', label: 'calculators.group_all' },
  { key: 'books', label: 'calculators.group_books' },
  { key: 'pdv', label: 'calculators.group_pdv' },
];

const TABS: { key: CalculatorKind; group: TabGroup; icon: LucideIcon; title: MessageKey; sub: MessageKey; Tab: (p: { s: Shared }) => ReactNode }[] = [
  { key: 'limit', group: 'small', icon: Gauge, title: 'calculators.tab_limit', sub: 'calculators.tab_limit_sub', Tab: LimitTab },
  { key: 'net', group: 'small', icon: PiggyBank, title: 'calculators.tab_net', sub: 'calculators.tab_net_sub', Tab: NetTab },
  { key: 'brackets', group: 'small', icon: Layers, title: 'calculators.tab_brackets', sub: 'calculators.tab_brackets_sub', Tab: BracketsTab },
  { key: 'contributions', group: 'all', icon: Receipt, title: 'calculators.tab_contributions', sub: 'calculators.tab_contributions_sub', Tab: ContributionsTab },
  { key: 'compare', group: 'all', icon: Scale, title: 'calculators.tab_compare', sub: 'calculators.tab_compare_sub', Tab: CompareTab },
  { key: 'profit_tax', group: 'books', icon: Landmark, title: 'calculators.tab_profit_tax', sub: 'calculators.tab_profit_tax_sub', Tab: ProfitTaxTab },
  { key: 'depreciation', group: 'books', icon: Warehouse, title: 'calculators.tab_depreciation', sub: 'calculators.tab_depreciation_sub', Tab: DepreciationTab },
  { key: 'vat_amount', group: 'pdv', icon: PercentIcon, title: 'calculators.tab_vat_amount', sub: 'calculators.tab_vat_amount_sub', Tab: VatAmountTab },
  { key: 'vat_month', group: 'pdv', icon: CalendarRange, title: 'calculators.tab_vat_month', sub: 'calculators.tab_vat_month_sub', Tab: VatMonthTab },
  { key: 'vat_threshold', group: 'pdv', icon: ArrowLeftRight, title: 'calculators.tab_vat_threshold', sub: 'calculators.tab_vat_threshold_sub', Tab: VatThresholdTab },
];

type Initial = {
  activity: Activity; year: number; month: number; income: string; bookExpenses: string;
  standard: Shared['standard'];
  /** The calculators to show, in this order; the firm page passes every kind. */
  kinds: readonly CalculatorKind[];
  /** The firm page groups its cards by who they are for; an SP's few cards need no headings. */
  grouped: boolean;
};

function Calculators({ initial, years, tab, onTab }: { initial: Initial; years: number[]; tab: string | undefined; onTab: (tab: string) => void }) {
  const { t } = useI18n();
  // Income, expenses, activity and year are shared by the tabs: switching tabs keeps what was typed.
  const [income, setIncome] = useState(initial.income);
  const [bookExpenses, setBookExpenses] = useState(initial.bookExpenses);
  const [activity, setActivity] = useState(initial.activity);
  const [year, setYear] = useState(initial.year);
  const s: Shared = { income, setIncome, activity, setActivity, year, setYear, years, bookExpenses, setBookExpenses, standard: initial.standard, month: initial.month };
  const tabs = initial.grouped
    ? GROUPS.flatMap((g) => TABS.filter((x) => x.group === g.key && initial.kinds.includes(x.key)))
    : initial.kinds.flatMap((k) => TABS.filter((x) => x.key === k));
  const current = tabs.some((x) => x.key === tab) ? tab! : tabs[0]!.key;
  // The firm page shows one group at a time; the group follows the selected calculator, so `?tab=` stays the one state.
  const group = tabs.find((x) => x.key === current)!.group;
  const groups: CalculatorTabGroups | undefined = initial.grouped
    ? {
      items: GROUPS.map((g) => ({ key: g.key, label: t(g.label) })),
      value: group,
      onValueChange: (next) => onTab(tabs.find((x) => x.group === next)!.key),
    }
    : undefined;
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 py-5 md:px-6">
      <header>
        <h1 className="text-[18px] font-semibold">{t('calculators.title')}</h1>
        <p className="text-[13px] text-fg-muted">{t(initial.grouped ? 'calculators.description_firm' : 'calculators.description')}</p>
      </header>
      <Tabs value={current} onValueChange={onTab} className="flex flex-col gap-5">
        <CalculatorTabsList groups={groups} items={tabs.map((x) => ({ value: x.key, group: x.group, icon: x.icon, title: t(x.title), subtitle: t(x.sub) }))} />
        {tabs.map(({ key, Tab }) => <TabsContent key={key} value={key}><Tab s={s} /></TabsContent>)}
      </Tabs>
    </div>
  );
}

/** "48320.50" → "48320,50" for the inputs; zero means "nothing yet", so the sample stays. */
const prefill = (amount: string | null | undefined, sample: string) => (amount && amount !== '0.00' ? amount.replace('.', ',') : sample);

export function CalculatorsPage({ spId, tab, onTab }: { spId?: string; tab: string | undefined; onTab: (tab: string) => void }) {
  const { data: config } = useQuery({ queryKey: ['calculators', 'config'], queryFn: fetchCalculatorConfig });
  const { data: sp } = useQuery({ queryKey: ['sp', spId, 'calculators-context'], queryFn: () => fetchCalculatorContext(spId!), enabled: !!spId });
  const bigger = !!sp && sp.tax_regime === 'STANDARD';
  // A bigger SP's books give income, recognised expenses and the advances paid; without them the samples are used.
  const summary = useQuery({ queryKey: ['sp', spId, 'taxes', 'summary', sp?.year, 'calculators'], queryFn: () => fetchTaxSummary(spId!, sp!.year), enabled: bigger, retry: false });
  if (!config || (spId && !sp) || (bigger && summary.isPending)) return null;
  const standard = summary.data?.standard ?? null;
  const month = Number(config.as_of.slice(5, 7));
  const income = standard ? prefill(standard.income, SAMPLE.income) : prefill(sp?.ytd_collected, SAMPLE.income);
  const initial: Initial = {
    activity: sp?.activity_type ?? 'PRIMARY', year: config.year, month, income,
    bookExpenses: prefill(standard?.recognized_expenses, SAMPLE.book_expenses),
    standard: standard ? { through_month: month, advances_paid: standard.advances_total === '0.00' ? '' : standard.advances_total.replace('.', ',') } : null,
    kinds: sp ? calculatorsFor(sp) : CALCULATOR_KINDS,
    grouped: !sp,
  };
  // A different SP (or new figures) starts the calculators over with its own values.
  return <Calculators key={`${spId ?? 'none'}-${income}-${initial.bookExpenses}`} initial={initial} years={config.years} tab={tab} onTab={onTab} />;
}
