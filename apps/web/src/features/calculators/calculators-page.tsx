import { CONTRIBUTION_ACTIVITIES, type CalculateInput, type CalculateOutput } from '@sp/contracts';
import { currencyLabel, formatMonth } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import {
  CalculatorLayout, CalculatorShareBar, CalculatorTabsList, Field, MoneyInput, Money, Percent, ResultEmpty, ResultHeadline, ResultRows,
  Select, Tabs, TabsContent, cn,
} from '@sp/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Gauge, Layers, PiggyBank, Receipt } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { calculate, fetchCalculatorConfig, fetchCalculatorContext } from '@/api';
import { errorText } from '@/shared/error-text';

type Kind = CalculateInput['kind'];
type Result<K extends Kind> = Extract<CalculateOutput, { kind: K }>;
type Activity = (typeof CONTRIBUTION_ACTIVITIES)[number];

const CURRENCY = currencyLabel('BAM');
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
/** Sample inputs (as in the previous app) so every tab opens with a result; an SP's own collected income replaces the income. */
const SAMPLE = { income: '48320', planned: '5000', expenses: '2140' } as const;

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

function AmountField({ label, hint, optional, value, onChange }: { label: string; hint?: string; optional?: boolean; value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  const invalid = parseAmount(value) === null;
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

const TABS = [
  { key: 'limit', icon: Gauge, title: 'calculators.tab_limit', sub: 'calculators.tab_limit_sub', Tab: LimitTab },
  { key: 'contributions', icon: Receipt, title: 'calculators.tab_contributions', sub: 'calculators.tab_contributions_sub', Tab: ContributionsTab },
  { key: 'net', icon: PiggyBank, title: 'calculators.tab_net', sub: 'calculators.tab_net_sub', Tab: NetTab },
  { key: 'brackets', icon: Layers, title: 'calculators.tab_brackets', sub: 'calculators.tab_brackets_sub', Tab: BracketsTab },
] as const;

function Calculators({ initial, years, tab, onTab }: { initial: { activity: Activity; year: number; income: string }; years: number[]; tab: string | undefined; onTab: (tab: string) => void }) {
  const { t } = useI18n();
  // Income, activity and year are shared by the tabs: switching tabs keeps what was typed.
  const [income, setIncome] = useState(initial.income);
  const [activity, setActivity] = useState(initial.activity);
  const [year, setYear] = useState(initial.year);
  const s: Shared = { income, setIncome, activity, setActivity, year, setYear, years };
  const current = TABS.some((x) => x.key === tab) ? tab! : TABS[0].key;
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 py-5 md:px-6">
      <header>
        <h1 className="text-[18px] font-semibold">{t('calculators.title')}</h1>
        <p className="text-[13px] text-fg-muted">{t('calculators.description')}</p>
      </header>
      <Tabs value={current} onValueChange={onTab} className="flex flex-col gap-5">
        <CalculatorTabsList items={TABS.map((x) => ({ value: x.key, icon: x.icon, title: t(x.title), subtitle: t(x.sub) }))} />
        {TABS.map(({ key, Tab }) => <TabsContent key={key} value={key}><Tab s={s} /></TabsContent>)}
      </Tabs>
    </div>
  );
}

export function CalculatorsPage({ spId, tab, onTab }: { spId?: string; tab: string | undefined; onTab: (tab: string) => void }) {
  const { data: config } = useQuery({ queryKey: ['calculators', 'config'], queryFn: fetchCalculatorConfig });
  const { data: sp } = useQuery({ queryKey: ['sp', spId, 'calculators-context'], queryFn: () => fetchCalculatorContext(spId!), enabled: !!spId });
  if (!config || (spId && !sp)) return null;
  const collected = sp?.ytd_collected && sp.ytd_collected !== '0.00' ? sp.ytd_collected.replace('.', ',') : SAMPLE.income;
  const initial = { activity: sp?.activity_type ?? 'PRIMARY', year: config.year, income: collected };
  // A different SP (or newly collected income) starts the calculators over with its own values.
  return <Calculators key={`${spId ?? 'none'}-${collected}`} initial={initial} years={config.years} tab={tab} onTab={onTab} />;
}

