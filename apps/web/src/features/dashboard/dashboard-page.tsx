import type { AttentionKind, Dashboard } from '@sp/contracts';
import { useI18n, useT } from '@sp/messages/react';
import { localizeParams } from '@/shared/dates';
import { BCP47 } from '@sp/messages';
import { Button, Code, DateText, Figure, Money, StatusBadge, type StatusTone } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { fetchDashboard } from '@/api';
import { MonthSelect, useMonthLabel } from '@/shared/month-select';
import { LimitBar } from '../overview/limit-bar';

export type DashboardSearch = { month?: string | undefined };

const ATTENTION_SECTION: Partial<Record<AttentionKind, string>> = {
  REVIEW_OPEN: 'review', STATEMENT_MISSING: 'statement-files', INVOICES_OVERDUE: 'invoices', INVOICES_NOT_SENT: 'invoices', EXPENSES_UNCATEGORIZED: 'expenses',
};
const ATTENTION_TONE: Record<AttentionKind, StatusTone> = {
  OBLIGATION_LATE: 'danger', OBLIGATION_DUE_SOON: 'warning', REVIEW_OPEN: 'warning', STATEMENT_MISSING: 'danger', INVOICES_OVERDUE: 'danger', INVOICES_NOT_SENT: 'warning',
  EXPENSES_UNCATEGORIZED: 'info', LIMIT_THRESHOLD: 'warning', SP_DATA_MISSING: 'info', RATE_MISSING: 'warning',
};
const ATTENTION_DOT: Partial<Record<StatusTone, string>> = { danger: 'bg-st-danger', warning: 'bg-st-warning', info: 'bg-accent' };
const OBLIGATION_TONE = { OPEN: 'warning', PAID: 'success', PAID_PARTLY: 'progress', WAIVED: 'neutral' } as const;

type CardTone = 'neutral' | 'success' | 'danger' | 'warning';
const CARD_TONE: Record<CardTone, string> = {
  neutral: 'border-line bg-surface',
  success: 'border-st-success/25 bg-st-success-bg/60',
  danger: 'border-st-danger/25 bg-st-danger-bg/60',
  warning: 'border-st-warning/25 bg-st-warning-bg/60',
};

/** Sign of a decimal string, for colouring only (never for arithmetic). */
function signTone(amount: string): CardTone {
  const n = Number(amount);
  return n > 0 ? 'success' : n < 0 ? 'danger' : 'neutral';
}

function Card({ title, children, className, action, tone = 'neutral' }: { title: string; children: React.ReactNode; className?: string; action?: React.ReactNode; tone?: CardTone }) {
  return (
    <section className={`rounded-lg border p-4 ${CARD_TONE[tone]} ${className ?? ''}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[12px] font-semibold uppercase tracking-wide text-fg-faint">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One horizontal bar per row, scaled to the largest value. */
function BarRows({ rows }: { rows: { key: string; label: string; value: string }[] }) {
  const t = useT();
  const max = Math.max(0, ...rows.map((r) => Number(r.value)));
  if (rows.length === 0 || max === 0) return <p className="text-[13px] text-fg-muted">{t('dash.chart_empty')}</p>;
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((r) => (
        <li key={r.key} className="text-[13px]">
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate">{r.label}</span>
            <Money amount={r.value} />
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-hover"><div className="h-full rounded-full bg-accent" style={{ width: `${(Number(r.value) / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

function MonthlyChart({ monthly }: { monthly: Dashboard['monthly'] }) {
  const { locale } = useI18n();
  const max = Math.max(1, ...monthly.flatMap((m) => [Number(m.income), Number(m.expenses)]));
  return (
    <div className="flex h-44 items-stretch gap-1.5 md:gap-3">
      {monthly.map((m) => {
        const [y = 0, mo = 1] = m.month.split('-').map(Number);
        const label = new Date(Date.UTC(y, mo - 1, 1)).toLocaleString(BCP47[locale], { month: 'short', timeZone: 'UTC' });
        return (
          <div key={m.month} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
            <div className="flex w-full flex-1 items-end gap-0.5">
              <div className="w-full rounded-t bg-money-in/70" style={{ height: `${(Number(m.income) / max) * 100}%` }} title={m.income} />
              <div className="w-full rounded-t bg-money-out/60" style={{ height: `${(Number(m.expenses) / max) * 100}%` }} title={m.expenses} />
            </div>
            <span className="text-[11px] text-fg-faint">{label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function DashboardPage({ spId, search, onSearch }: { spId: string; search: DashboardSearch; onSearch: (p: DashboardSearch) => void }) {
  const { t, locale } = useI18n();
  const monthLabel = useMonthLabel();
  const { data: d } = useQuery({ queryKey: ['sp', spId, 'dashboard', search.month ?? 'current'], queryFn: () => fetchDashboard(spId, search.month) });
  if (!d) return <div className="min-h-0 flex-1" />;

  const hour = Number(new Date().toLocaleString('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Europe/Sarajevo' }));
  const greeting = hour < 11 ? 'dash.greeting_morning' : hour < 18 ? 'dash.greeting_day' : 'dash.greeting_evening';
  const firstName = d.sp.owner_name.split(' ')[0] ?? d.sp.owner_name;
  const status =
    d.limit.state === 'OVER' ? t('dash.status_over')
    : d.limit.state === 'PROJECTED_OVER' ? t('dash.status_projected')
    : d.sp.activity_code && d.sp.municipality ? t('dash.status_small', { code: d.sp.activity_code, municipality: d.sp.municipality })
    : t('dash.status_small_plain');
  const statusTone: StatusTone = d.limit.state === 'OVER' ? 'danger' : d.limit.state === 'SAFE' ? 'success' : 'warning';
  const empty = Number(d.year.income) === 0 && Number(d.year.expenses) === 0 && d.year.invoices_issued === 0;
  const customerRows = [
    ...d.by_customer.map((c) => ({ key: c.customer_id ?? 'none', label: c.name ?? t('dash.no_customer'), value: c.total })),
    ...(Number(d.by_customer_others) > 0 ? [{ key: 'others', label: t('dash.others'), value: d.by_customer_others }] : []),
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex flex-col gap-4 p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight md:text-[22px]">{t(greeting, { name: firstName })}</h1>
            <div className="mt-1.5"><StatusBadge tone={statusTone}>{status}</StatusBadge></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <MonthSelect value={d.month} onChange={(month) => onSearch({ month })} />
            <Button variant="secondary" asChild><Link to="/sp/$spId/$section" params={{ spId, section: 'statements' }}>{t('dash.upload_statement')}</Link></Button>
            <Button asChild><Link to="/sp/$spId/$section" params={{ spId, section: 'invoices' }}>{t('dash.new_invoice')}</Link></Button>
          </div>
        </div>

        {empty ? (
          <Card title={t('dash.this_month')}>
            <p className="text-[13.5px] text-fg-muted">{t('dash.empty_body')}</p>
            <Button className="mt-3" asChild><Link to="/sp/$spId/$section" params={{ spId, section: 'statement-files' }}>{t('dash.empty_cta')}</Link></Button>
          </Card>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Card tone="success" title={`${t('dash.income')} · ${monthLabel(d.month)}`}><div className="text-[22px] font-semibold tracking-tight"><Money amount={d.hero.income} tone="in" /></div></Card>
          <Card tone="danger" title={t('dash.expenses')}><div className="text-[22px] font-semibold tracking-tight"><Money amount={d.hero.expenses} tone="out" /></div></Card>
          <Card tone={signTone(d.hero.difference)} title={t('dash.difference')}><div className="text-[22px] font-semibold tracking-tight"><Money amount={d.hero.difference} tone={Number(d.hero.difference) > 0 ? 'in' : 'auto'} /></div></Card>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <Card tone={d.limit.state === 'OVER' ? 'danger' : d.limit.state === 'PROJECTED_OVER' ? 'warning' : 'neutral'} title={t('dash.limit_title')}>
            <div className="mb-2 text-[24px] font-semibold"><Figure>{Math.round(d.limit.percent)}%</Figure></div>
            <LimitBar value={Math.round(d.limit.percent)} />
            <dl className="mt-3 flex flex-col gap-1 text-[12.5px]">
              <div className="flex justify-between"><dt className="text-fg-muted">{t('dash.limit_ytd')}</dt><dd><Money amount={d.limit.ytd} /></dd></div>
              <div className="flex justify-between"><dt className="text-fg-muted">{t('dash.limit_remaining')}</dt><dd><Money amount={d.limit.remaining} /></dd></div>
              {d.limit.projected ? <div className="flex justify-between"><dt className="text-fg-muted">{t('dash.limit_projected')}</dt><dd><Money amount={d.limit.projected} /></dd></div> : null}
            </dl>
            <p className="mt-2 text-[12.5px] text-fg-muted">{t(`dash.limit_state.${d.limit.state}`)}</p>
          </Card>
          <Card title={t('dash.attention')} className="lg:col-span-2">
            {d.attention.length === 0 ? (
              <p className="text-[13.5px] text-fg-muted">{t('dash.attention_empty')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {d.attention.map((a) => {
                  const section = ATTENTION_SECTION[a.kind];
                  const text = t(`dash.attention.${a.kind}`, { count: a.count, ...localizeParams(a.params, locale) });
                  return (
                    <li key={a.kind} className="flex items-center justify-between gap-3 py-2 text-[13.5px]">
                      <span className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className={`size-2 flex-none rounded-full ${ATTENTION_DOT[ATTENTION_TONE[a.kind]] ?? 'bg-fg-faint'}`} />
                        {section ? <Link to="/sp/$spId/$section" params={{ spId, section }} className="truncate hover:underline">{text}</Link> : <span className="truncate">{text}</span>}
                      </span>
                      {a.amount ? <Money amount={a.amount} /> : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <Card title={t('dash.chart_monthly')} className="lg:col-span-2"><MonthlyChart monthly={d.monthly} /></Card>
          <Card title={t('dash.receivables')} action={<span className="text-[12px] text-fg-muted">{t('dash.receivables_count', { count: d.receivables.count })}</span>}>
            {d.receivables.count === 0 ? (
              <p className="text-[13px] text-fg-muted">{t('dash.receivables_empty')}</p>
            ) : (
              <>
                <div className="text-[22px] font-semibold tracking-tight"><Money amount={d.receivables.total} /></div>
                <dl className="mt-2 flex flex-col gap-1 text-[12.5px]">
                  <div className="flex justify-between"><dt className="text-fg-muted">{t('dash.aging_in_time')}</dt><dd><Money amount={d.receivables.in_time} /></dd></div>
                  <div className="flex justify-between"><dt className="text-fg-muted">{t('dash.aging_1_30')}</dt><dd><Money amount={d.receivables.late_1_30} /></dd></div>
                  <div className="flex justify-between"><dt className="text-fg-muted">{t('dash.aging_30_plus')}</dt><dd><Money amount={d.receivables.late_30_plus} /></dd></div>
                </dl>
                <ul className="mt-3 divide-y divide-line">
                  {d.receivables.top.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 py-1.5 text-[13px]">
                      <span className="min-w-0 truncate">{r.customer} {r.number ? <Code>{r.number}</Code> : null}</span>
                      <Money amount={r.amount} currency={r.currency} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <Card title={t('dash.chart_customers')}><BarRows rows={customerRows} /></Card>
          <Card title={t('dash.chart_categories')}><CategoryRows categories={d.by_category} /></Card>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <Card title={t('dash.year_title')}>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-[13px]">
              <Stat label={t('dash.year_income')}><Money amount={d.year.income} tone="in" /></Stat>
              <Stat label={t('dash.year_expenses')}><Money amount={d.year.expenses} /></Stat>
              <Stat label={t('dash.year_difference')}><Money amount={d.year.difference} tone="auto" /></Stat>
              <Stat label={t('dash.year_avg_income')}><Money amount={d.year.avg_monthly_income} /></Stat>
              <Stat label={t('dash.year_taxes')}><Money amount={d.year.taxes_paid} /></Stat>
              <Stat label={t('dash.year_contributions')}><Money amount={d.year.contributions_paid} /></Stat>
              <Stat label={t('dash.year_invoices')}><Figure>{d.year.invoices_issued}</Figure></Stat>
              <Stat label={t('dash.year_on_time')}>{d.year.paid_on_time_percent === null ? '—' : <Figure>{Math.round(d.year.paid_on_time_percent)}%</Figure>}</Stat>
              <Stat label={t('dash.year_avg_days')}>{d.year.avg_days_to_collect === null ? '—' : <Figure>{Math.round(d.year.avg_days_to_collect)}</Figure>}</Stat>
            </dl>
          </Card>
          <Card title={t('dash.obligations', { month: monthLabel(d.obligations.month) })}>
            {d.obligations.items.length === 0 ? (
              <p className="text-[13px] text-fg-muted">{t('dash.obligations_empty')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {d.obligations.items.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-3 py-2 text-[13.5px]">
                    <div className="min-w-0">
                      <div>{t(`obligation.kind.${o.kind}`)}</div>
                      <div className="text-[12px] text-fg-faint">{t('obligation.due', { date: o.due_date })}{o.paid_on ? <> · <DateText value={o.paid_on} /></> : null}</div>
                    </div>
                    <div className="flex flex-none flex-col items-end gap-1">
                      <Money amount={o.amount} />
                      <StatusBadge tone={OBLIGATION_TONE[o.status]}>{t(`obligation.status.${o.status}`)}</StatusBadge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[12px] text-fg-muted">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function CategoryRows({ categories }: { categories: Dashboard['by_category'] }) {
  const { locale, t } = useI18n();
  const rows = categories.map((c) => ({
    key: c.category ?? 'none',
    label: c.name_ba || c.name_en ? ((locale === 'ba' ? c.name_ba : c.name_en) ?? c.name_ba ?? c.name_en ?? '') : c.category ? t(`expense_category.${c.category}` as 'expense_category.sys_taxes') : t('dash.uncategorized'),
    value: c.total,
  }));
  return <BarRows rows={rows} />;
}
