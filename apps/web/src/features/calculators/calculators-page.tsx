import { CONTRIBUTION_ACTIVITIES, type CalculateInput, type CalculateOutput } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Field, Figure, Input, Money, Percent, Select, cn } from '@sp/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { calculate, fetchCalculatorConfig, fetchCalculatorContext } from '@/api';
import { DetailRow } from '../shared/detail';
import { Card, TabbedPage, useErrorToast } from '../settings/common';

type Kind = CalculateInput['kind'];
type Result<K extends Kind> = Extract<CalculateOutput, { kind: K }>;
type Ctx = { activity: (typeof CONTRIBUTION_ACTIVITIES)[number]; year: number; collected: string };

const normalize = (v: string) => v.trim().replace(',', '.');

/** Progress toward the annual limit; amber above 75 %, red above 90 %. */
function ShareBar({ share }: { share: string }) {
  const pct = Math.round(Number(share) * 100);
  const tone = pct >= 90 ? 'bg-st-danger' : pct >= 75 ? 'bg-st-warning' : 'bg-accent';
  return (
    <div className="flex w-full items-center gap-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-hover"><div className={cn('h-full rounded-full', tone)} style={{ width: `${Math.min(100, pct)}%` }} /></div>
      <Figure className="w-12 text-right text-[12.5px]">{pct}%</Figure>
    </div>
  );
}

function useCalc<K extends Kind>() {
  const onError = useErrorToast();
  const [result, setResult] = useState<CalculateOutput | null>(null);
  const run = useMutation({ mutationFn: (input: CalculateInput) => calculate(input), onSuccess: setResult, onError });
  return { run: (input: CalculateInput) => run.mutate(input), pending: run.isPending, result: result as Result<K> | null };
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

function LimitTab({ ctx }: { ctx: Ctx }) {
  const t = useT();
  const [collected, setCollected] = useState(ctx.collected);
  const [planned, setPlanned] = useState('');
  const { run, pending, result } = useCalc<'limit'>();
  return (
    <Card title={t('calculators.limit_title')} hint={t('calculators.limit_hint')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('calculators.collected')}><Input inputMode="decimal" value={collected} onChange={(e) => setCollected(e.target.value)} /></Field>
        <Field label={t('calculators.planned')}><Input inputMode="decimal" value={planned} onChange={(e) => setPlanned(e.target.value)} /></Field>
      </div>
      <div><Button variant="primary" disabled={pending || !collected} onClick={() => run({ kind: 'limit', collected: normalize(collected), ...(planned ? { planned: normalize(planned) } : {}) })}>{t('calculators.calculate')}</Button></div>
      {result ? (
        <div className="flex flex-col gap-3">
          <ShareBar share={result.used_share} />
          {result.over_limit ? <p className="text-[13.5px] text-st-danger">{t('calculators.over_limit')}</p> : result.warn ? <p className="text-[13.5px] text-st-warning">{t('calculators.near_limit')}</p> : null}
          <dl>
            <DetailRow label={t('calculators.limit')}><Money amount={result.limit} /></DetailRow>
            <DetailRow label={t('calculators.remaining')}><Money amount={result.remaining} /></DetailRow>
            <DetailRow label={t('calculators.tax_now')}>{result.tax_now ? <Money amount={result.tax_now} /> : t('calculators.tax_na')}</DetailRow>
            {result.after ? (
              <>
                <DetailRow label={t('calculators.after_total')}><Money amount={result.after.total} /></DetailRow>
                <DetailRow label={t('calculators.after_tax')}>{result.after.tax ? <Money amount={result.after.tax} /> : t('calculators.tax_na')}</DetailRow>
                <DetailRow label={t('calculators.extra_tax')}>{result.after.extra_tax ? <Money amount={result.after.extra_tax} /> : t('calculators.tax_na')}</DetailRow>
              </>
            ) : null}
          </dl>
        </div>
      ) : null}
    </Card>
  );
}

function ActivityField({ value, onChange }: { value: Ctx['activity']; onChange: (v: Ctx['activity']) => void }) {
  const t = useT();
  return (
    <Field label={t('calculators.activity')}>
      <Select value={value} onValueChange={(v) => onChange(v as Ctx['activity'])} options={CONTRIBUTION_ACTIVITIES.map((a) => ({ value: a, label: t(`calculators.activity.${a}` as MessageKey) }))} />
    </Field>
  );
}

function YearField({ value, years, onChange }: { value: number; years: number[]; onChange: (v: number) => void }) {
  const t = useT();
  return <Field label={t('calculators.year')}><Select value={String(value)} onValueChange={(v) => onChange(Number(v))} options={years.map((y) => ({ value: String(y), label: String(y) }))} /></Field>;
}

function ContributionsTab({ ctx, years }: { ctx: Ctx; years: number[] }) {
  const t = useT();
  const [activity, setActivity] = useState(ctx.activity);
  const [year, setYear] = useState(ctx.year);
  const [months, setMonths] = useState(12);
  const { run, pending, result } = useCalc<'contributions'>();
  return (
    <Card title={t('calculators.contributions_title')} hint={t('calculators.contributions_hint')}>
      <div className="grid gap-4 sm:grid-cols-3">
        <ActivityField value={activity} onChange={setActivity} />
        <YearField value={year} years={years} onChange={setYear} />
        <Field label={t('calculators.months')}><Select value={String(months)} onValueChange={(v) => setMonths(Number(v))} options={MONTHS.map((m) => ({ value: String(m), label: String(m) }))} /></Field>
      </div>
      <div><Button variant="primary" disabled={pending} onClick={() => run({ kind: 'contributions', activity, year, months })}>{t('calculators.calculate')}</Button></div>
      {result ? (
        <dl>
          <DetailRow label={t('calculators.salary', { year: result.reference_year })}><Money amount={result.salary} /></DetailRow>
          <DetailRow label={t('calculators.base')}><Money amount={result.base} /></DetailRow>
          {result.lines.map((l) => <DetailRow key={l.code} label={t(`calculators.line.${l.code}` as MessageKey)}><Money amount={l.amount} /></DetailRow>)}
          <DetailRow label={t('calculators.monthly_total')}><Money amount={result.monthly_total} /></DetailRow>
          <DetailRow label={t('calculators.total_months', { months: result.months })}><Money amount={result.total} className="font-semibold" /></DetailRow>
        </dl>
      ) : null}
    </Card>
  );
}

function NetTab({ ctx, years }: { ctx: Ctx; years: number[] }) {
  const t = useT();
  const [income, setIncome] = useState(ctx.collected);
  const [expenses, setExpenses] = useState('');
  const [activity, setActivity] = useState(ctx.activity);
  const [year, setYear] = useState(ctx.year);
  const [start, setStart] = useState(1);
  const [end, setEnd] = useState(12);
  const { run, pending, result } = useCalc<'net'>();
  const months = MONTHS.map((m) => ({ value: String(m), label: String(m) }));
  return (
    <Card title={t('calculators.net_title')} hint={t('calculators.net_hint')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('calculators.income')}><Input inputMode="decimal" value={income} onChange={(e) => setIncome(e.target.value)} /></Field>
        <Field label={t('calculators.expenses')}><Input inputMode="decimal" value={expenses} onChange={(e) => setExpenses(e.target.value)} /></Field>
        <ActivityField value={activity} onChange={setActivity} />
        <YearField value={year} years={years} onChange={setYear} />
        <Field label={t('calculators.start_month')}><Select value={String(start)} onValueChange={(v) => setStart(Number(v))} options={months} /></Field>
        <Field label={t('calculators.end_month')}><Select value={String(end)} onValueChange={(v) => setEnd(Number(v))} options={months} /></Field>
      </div>
      <div>
        <Button variant="primary" disabled={pending || !income || end < start} onClick={() => run({ kind: 'net', income: normalize(income), start_month: start, end_month: end, ...(expenses ? { expenses: normalize(expenses) } : {}), activity, year })}>{t('calculators.calculate')}</Button>
      </div>
      {result ? (
        <div className="flex flex-col gap-3">
          {result.over_limit ? <p className="text-[13.5px] text-st-danger">{t('calculators.over_limit')}</p> : null}
          <dl>
            <DetailRow label={t('calculators.income')}><Money amount={result.income} /></DetailRow>
            <DetailRow label={t('calculators.tax')}>{result.tax ? <Money amount={result.tax} /> : t('calculators.tax_na')}</DetailRow>
            <DetailRow label={t('calculators.contributions', { months: result.contribution_months })}><Money amount={result.contributions} /></DetailRow>
            <DetailRow label={t('calculators.expenses')}><Money amount={result.expenses} /></DetailRow>
            <DetailRow label={t('calculators.net')}>{result.net ? <Money amount={result.net} className="font-semibold" /> : t('calculators.tax_na')}</DetailRow>
          </dl>
        </div>
      ) : null}
    </Card>
  );
}

function BracketsTab({ ctx }: { ctx: Ctx }) {
  const t = useT();
  const [income, setIncome] = useState(ctx.collected);
  const { run, pending, result } = useCalc<'brackets'>();
  const row = (k: string, children: ReactNode) => <td key={k} className="px-2 py-1.5 text-right">{children}</td>;
  return (
    <Card title={t('calculators.brackets_title')} hint={t('calculators.brackets_hint')}>
      <div className="max-w-xs"><Field label={t('calculators.income')}><Input inputMode="decimal" value={income} onChange={(e) => setIncome(e.target.value)} /></Field></div>
      <div><Button variant="primary" disabled={pending || !income} onClick={() => run({ kind: 'brackets', income: normalize(income) })}>{t('calculators.calculate')}</Button></div>
      {result ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="text-fg-faint"><th className="px-2 py-1.5 text-left font-medium">{t('calculators.bracket_from')}</th><th className="px-2 py-1.5 text-right font-medium">{t('calculators.bracket_to')}</th><th className="px-2 py-1.5 text-right font-medium">{t('calculators.bracket_tax')}</th></tr></thead>
            <tbody>
              {result.rows.map((r) => (
                <tr key={r.from} className={cn('border-t border-line', r.applicable && 'bg-accent-soft')}>
                  <td className="px-2 py-1.5"><Money amount={r.from} /></td>
                  {row('to', <Money amount={r.to} />)}
                  {row('tax', r.kind === 'FIXED' && r.fixed ? <Money amount={r.fixed} /> : r.rate ? <Percent value={Number(r.rate) * 100} decimals={0} /> : null)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-[13.5px]">{t('calculators.tax_result')}: {result.tax ? <Money amount={result.tax} className="font-semibold" /> : t('calculators.tax_na')}</p>
        </div>
      ) : null}
    </Card>
  );
}

export function CalculatorsPage({ spId, tab, onTab }: { spId?: string; tab: string | undefined; onTab: (tab: string) => void }) {
  const { data: config } = useQuery({ queryKey: ['calculators', 'config'], queryFn: fetchCalculatorConfig });
  const { data: sp } = useQuery({ queryKey: ['sp', spId, 'calculators-context'], queryFn: () => fetchCalculatorContext(spId!), enabled: !!spId });
  if (!config || (spId && !sp)) return null;
  const ctx: Ctx = { activity: sp?.activity_type ?? 'PRIMARY', year: config.year, collected: sp?.ytd_collected && sp.ytd_collected !== '0.00' ? sp.ytd_collected : '' };
  const key = `${spId ?? 'none'}-${ctx.collected}`;
  const tabs = [
    { key: 'limit', label: 'calculators.tab_limit' as const, content: <LimitTab key={key} ctx={ctx} /> },
    { key: 'contributions', label: 'calculators.tab_contributions' as const, content: <ContributionsTab key={key} ctx={ctx} years={config.years} /> },
    { key: 'net', label: 'calculators.tab_net' as const, content: <NetTab key={key} ctx={ctx} years={config.years} /> },
    { key: 'brackets', label: 'calculators.tab_brackets' as const, content: <BracketsTab key={key} ctx={ctx} /> },
  ];
  return <TabbedPage title="calculators.title" description="calculators.description" tabs={tabs} tab={tab} onTab={onTab} />;
}
