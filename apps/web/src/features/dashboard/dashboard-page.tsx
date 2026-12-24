import type { AttentionKind, Dashboard } from '@sp/contracts';
import { useI18n } from '@sp/messages/react';
import { localizeParams } from '@/shared/dates';
import { BCP47, type Locale } from '@sp/messages';
import { Button, Code, DateText, Figure, IconChip, Money, StatusBadge, type StatusTone } from '@sp/ui';
import {
  AlertTriangle, ArrowDownLeft, ArrowUpRight, BarChart3, CalendarClock, ChevronRight, ClipboardCheck, FileX, Gauge, Hourglass, Landmark, Plus, Receipt, Scale,
  Send, Tags, Upload, UserRound, Users, Wallet, type LucideIcon,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { fetchDashboard } from '@/api';
import { MonthSelect, useMonthLabel } from '@/shared/month-select';
import { SpFlags } from '@/shared/sp-flags';
import { LimitBar } from '../overview/limit-bar';

export type DashboardSearch = { month?: string | undefined };

const ATTENTION_SECTION: Partial<Record<AttentionKind, string>> = {
  REVIEW_OPEN: 'review', STATEMENT_MISSING: 'statement-files', INVOICES_OVERDUE: 'invoices', INVOICES_NOT_SENT: 'invoices', EXPENSES_UNCATEGORIZED: 'expenses',
};
const ATTENTION_TONE: Record<AttentionKind, StatusTone> = {
  OBLIGATION_LATE: 'danger', OBLIGATION_DUE_SOON: 'warning', REVIEW_OPEN: 'warning', STATEMENT_MISSING: 'danger', INVOICES_OVERDUE: 'danger', INVOICES_NOT_SENT: 'warning',
  EXPENSES_UNCATEGORIZED: 'info', LIMIT_THRESHOLD: 'warning', SP_DATA_MISSING: 'info', RATE_MISSING: 'warning',
};
const ATTENTION_ICON: Record<AttentionKind, LucideIcon> = {
  OBLIGATION_LATE: CalendarClock, OBLIGATION_DUE_SOON: CalendarClock, REVIEW_OPEN: ClipboardCheck, STATEMENT_MISSING: FileX, INVOICES_OVERDUE: Hourglass,
  INVOICES_NOT_SENT: Send, EXPENSES_UNCATEGORIZED: Tags, LIMIT_THRESHOLD: Gauge, SP_DATA_MISSING: UserRound, RATE_MISSING: Landmark,
};
const OBLIGATION_TONE = { OPEN: 'warning', PAID: 'success', PAID_PARTLY: 'progress', WAIVED: 'neutral' } as const;

type CardTone = 'neutral' | 'warning' | 'danger';
const CARD_TONE: Record<CardTone, string> = {
  neutral: 'border-line bg-surface',
  warning: 'border-st-warning/30 bg-st-warning-bg/50',
  danger: 'border-st-danger/30 bg-st-danger-bg/50',
};

/** A white card; colour lives on the icon chip, only the limit card tints itself (warning/danger). */
function Card({ title, icon: Icon, children, className, action, tone = 'neutral' }: { title: string; icon?: LucideIcon; children: React.ReactNode; className?: string; action?: React.ReactNode; tone?: CardTone }) {
  return (
    <section className={`rounded-lg border p-4 ${CARD_TONE[tone]} ${className ?? ''}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-fg-faint">
          {Icon ? <Icon aria-hidden className="size-4 flex-none" /> : null}
          <span className="truncate">{title}</span>
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A KPI card: icon chip + label, big figure, one supporting line. */
function MetricCard({ title, icon, tone, children, hint }: { title: string; icon: LucideIcon; tone: StatusTone; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface p-4">
      <div className="flex items-center gap-2.5">
        <IconChip icon={icon} tone={tone} />
        <h2 className="min-w-0 truncate text-[12px] font-semibold uppercase tracking-wide text-fg-faint">{title}</h2>
      </div>
      <div className="mt-3 text-[24px] font-semibold tracking-tight">{children}</div>
      <div className="mt-1 min-h-4 text-[12px] text-fg-muted">{hint}</div>
    </section>
  );
}

/** Quiet empty state: an icon, one line, an optional call to action. */
function EmptyHint({ icon: Icon, text, cta }: { icon: LucideIcon; text: string; cta?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-4 text-center">
      <IconChip icon={Icon} tone="muted" />
      <p className="max-w-xs text-[13px] text-fg-muted">{text}</p>
      {cta}
    </div>
  );
}

/** One horizontal bar per row, scaled to the largest value. */
function BarRows({ rows, empty }: { rows: { key: string; label: string; value: string }[]; empty: React.ReactNode }) {
  const max = Math.max(0, ...rows.map((r) => Number(r.value)));
  if (rows.length === 0 || max === 0) return <>{empty}</>;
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

const GHOST_BARS = [30, 45, 38, 60, 52, 70, 48, 64, 56, 75, 58, 82];

function MonthlyChart({ monthly, emptyText, cta }: { monthly: Dashboard['monthly']; emptyText: string; cta: React.ReactNode }) {
  const { locale } = useI18n();
  const max = Math.max(1, ...monthly.flatMap((m) => [Number(m.income), Number(m.expenses)]));
  const empty = monthly.every((m) => Number(m.income) === 0 && Number(m.expenses) === 0);
  return (
    <div className="relative">
      {empty ? (
        <>
          <div aria-hidden className="absolute inset-x-0 top-0 flex h-44 items-end gap-1.5 opacity-60 md:gap-3">
            {GHOST_BARS.map((h, i) => <div key={i} className="flex-1 rounded-t bg-hover" style={{ height: `${h}%` }} />)}
          </div>
          <div className="absolute inset-x-0 top-0 z-10 flex h-44 flex-col items-center justify-center gap-2 text-center">
            <p className="max-w-xs rounded-md bg-surface/90 px-2 text-[13px] text-fg-muted">{emptyText}</p>
            {cta}
          </div>
        </>
      ) : null}
      <MonthlyBars monthly={monthly} max={max} locale={locale} />
    </div>
  );
}

function MonthlyBars({ monthly, max, locale }: { monthly: Dashboard['monthly']; max: number; locale: Locale }) {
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
    : null;
  const statusTone: StatusTone = d.limit.state === 'OVER' ? 'danger' : d.limit.state === 'SAFE' ? 'success' : 'warning';
  const empty = Number(d.year.income) === 0 && Number(d.year.expenses) === 0 && d.year.invoices_issued === 0;
  const income = Number(d.hero.income);
  const margin = income > 0 ? Math.round((Number(d.hero.difference) / income) * 100) : null;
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
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5"><SpFlags sp={d.sp} />{status ? <StatusBadge tone={statusTone}>{status}</StatusBadge> : null}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <MonthSelect value={d.month} onChange={(month) => onSearch({ month })} />
            <Button variant="secondary" asChild><Link to="/sp/$spId/$section" params={{ spId, section: 'statements' }}><Upload />{t('dash.upload_statement')}</Link></Button>
            <Button asChild><Link to="/sp/$spId/$section" params={{ spId, section: 'invoices' }}><Plus />{t('dash.new_invoice')}</Link></Button>
          </div>
        </div>

        {empty ? (
          <Card title={t('dash.this_month')} icon={Wallet}>
            <p className="text-[13.5px] text-fg-muted">{t('dash.empty_body')}</p>
            <Button className="mt-3" asChild><Link to="/sp/$spId/$section" params={{ spId, section: 'statement-files' }}><Upload />{t('dash.empty_cta')}</Link></Button>
          </Card>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <MetricCard icon={ArrowDownLeft} tone="success" title={`${t('dash.income')} · ${monthLabel(d.month)}`}><Money amount={d.hero.income} tone="in" /></MetricCard>
          <MetricCard icon={ArrowUpRight} tone="danger" title={t('dash.expenses')} hint={margin !== null ? t('dash.margin', { percent: Math.round((Number(d.hero.expenses) / Number(d.hero.income)) * 100) }) : null}>
            <Money amount={d.hero.expenses} tone="out" />
          </MetricCard>
          <MetricCard icon={Scale} tone={Number(d.hero.difference) < 0 ? 'danger' : Number(d.hero.difference) > 0 ? 'success' : 'neutral'} title={t('dash.difference')} hint={margin !== null ? t('dash.margin', { percent: margin }) : null}>
            <Money amount={d.hero.difference} tone="auto" />
          </MetricCard>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <Card tone={d.limit.state === 'OVER' ? 'danger' : d.limit.state === 'PROJECTED_OVER' ? 'warning' : 'neutral'} title={t('dash.limit_title')} icon={Gauge}>
            <div className="mb-2 text-[24px] font-semibold"><Figure>{Math.round(d.limit.percent)}%</Figure></div>
            <LimitBar value={Math.round(d.limit.percent)} />
            <dl className="mt-3 flex flex-col gap-1 text-[12.5px]">
              <div className="flex justify-between"><dt className="text-fg-muted">{t('dash.limit_ytd')}</dt><dd><Money amount={d.limit.ytd} /></dd></div>
              <div className="flex justify-between"><dt className="text-fg-muted">{t('dash.limit_remaining')}</dt><dd><Money amount={d.limit.remaining} /></dd></div>
              {d.limit.projected ? <div className="flex justify-between"><dt className="text-fg-muted">{t('dash.limit_projected')}</dt><dd><Money amount={d.limit.projected} /></dd></div> : null}
            </dl>
            <p className="mt-2 text-[12.5px] text-fg-muted">{t(`dash.limit_state.${d.limit.state}`)}</p>
          </Card>
          <Card
            title={t('dash.attention')}
            icon={AlertTriangle}
            className="lg:col-span-2"
            action={d.attention.length > 0 ? <StatusBadge tone={d.attention.some((a) => ATTENTION_TONE[a.kind] === 'danger') ? 'danger' : 'warning'}>{d.attention.length}</StatusBadge> : null}
          >
            {d.attention.length === 0 ? (
              <EmptyHint icon={ClipboardCheck} text={t('dash.attention_empty')} />
            ) : (
              <ul className="-my-1 divide-y divide-line">
                {d.attention.map((a) => {
                  const section = ATTENTION_SECTION[a.kind];
                  const text = t(`dash.attention.${a.kind}`, { count: a.count, ...localizeParams(a.params, locale) });
                  const body = (
                    <>
                      <IconChip size="sm" icon={ATTENTION_ICON[a.kind]} tone={ATTENTION_TONE[a.kind]} />
                      <span className="min-w-0 flex-1 truncate">{text}</span>
                      {a.amount ? <Money amount={a.amount} /> : null}
                      {section ? <ChevronRight aria-hidden className="size-4 flex-none text-fg-faint" /> : null}
                    </>
                  );
                  return (
                    <li key={a.kind}>
                      {section ? (
                        <Link to="/sp/$spId/$section" params={{ spId, section }} className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2 text-[13.5px] hover:bg-hover">{body}</Link>
                      ) : (
                        <div className="-mx-2 flex items-center gap-3 px-2 py-2 text-[13.5px]">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <Card title={t('dash.chart_monthly')} icon={BarChart3} className="lg:col-span-2">
            <MonthlyChart
              monthly={d.monthly}
              emptyText={t('dash.chart_monthly_empty')}
              cta={<Button size="sm" asChild><Link to="/sp/$spId/$section" params={{ spId, section: 'statements' }}><Upload />{t('dash.upload_statement')}</Link></Button>}
            />
          </Card>
          <Card title={t('dash.receivables')} icon={Hourglass} action={<span className="text-[12px] text-fg-muted">{t('dash.receivables_count', { count: d.receivables.count })}</span>}>
            {d.receivables.count === 0 ? (
              <EmptyHint icon={Receipt} text={t('dash.receivables_empty')} />
            ) : (
              <>
                <div className="text-[22px] font-semibold tracking-tight"><Money amount={d.receivables.total} /></div>
                <AgingBar
                  parts={[
                    { key: 'in_time', label: t('dash.aging_in_time'), amount: d.receivables.in_time, fill: 'bg-st-success' },
                    { key: '1_30', label: t('dash.aging_1_30'), amount: d.receivables.late_1_30, fill: 'bg-st-warning' },
                    { key: '30_plus', label: t('dash.aging_30_plus'), amount: d.receivables.late_30_plus, fill: 'bg-st-danger' },
                  ]}
                />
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
          <Card title={t('dash.chart_customers')} icon={Users}>
            <BarRows
              rows={customerRows}
              empty={<EmptyHint icon={Users} text={t('dash.chart_empty')} cta={<Button size="sm" asChild><Link to="/sp/$spId/$section" params={{ spId, section: 'invoices' }}><Plus />{t('dash.new_invoice')}</Link></Button>} />}
            />
          </Card>
          <Card title={t('dash.chart_categories')} icon={Tags}>
            <CategoryRows
              categories={d.by_category}
              empty={<EmptyHint icon={Tags} text={t('dash.chart_empty')} cta={<Button size="sm" asChild><Link to="/sp/$spId/$section" params={{ spId, section: 'statements' }}><Upload />{t('dash.upload_statement')}</Link></Button>} />}
            />
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <Card title={t('dash.year_title')} icon={BarChart3}>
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
          <Card title={t('dash.obligations', { month: monthLabel(d.obligations.month) })} icon={CalendarClock}>
            {d.obligations.items.length === 0 ? (
              <EmptyHint icon={CalendarClock} text={t('dash.obligations_empty')} />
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

/** One segmented bar for outstanding invoices by age, with a legend underneath. */
function AgingBar({ parts }: { parts: { key: string; label: string; amount: string; fill: string }[] }) {
  const total = parts.reduce((sum, p) => sum + Number(p.amount), 0);
  return (
    <div className="mt-3">
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-hover">
        {parts.filter((p) => Number(p.amount) > 0).map((p) => <div key={p.key} className={`h-full ${p.fill}`} style={{ width: `${(Number(p.amount) / total) * 100}%` }} />)}
      </div>
      <dl className="mt-2.5 flex flex-col gap-1 text-[12.5px]">
        {parts.map((p) => (
          <div key={p.key} className="flex items-center justify-between gap-2">
            <dt className="flex items-center gap-2 text-fg-muted"><span aria-hidden className={`size-2 rounded-full ${p.fill}`} />{p.label}</dt>
            <dd><Money amount={p.amount} /></dd>
          </div>
        ))}
      </dl>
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

function CategoryRows({ categories, empty }: { categories: Dashboard['by_category']; empty: React.ReactNode }) {
  const { locale, t } = useI18n();
  const rows = categories.map((c) => ({
    key: c.category ?? 'none',
    label: c.name_ba || c.name_en ? ((locale === 'en' ? c.name_en : c.name_ba) ?? c.name_ba ?? c.name_en ?? '') : c.category ? t(`expense_category.${c.category.toLowerCase()}` as 'expense_category.sys_taxes') : t('dash.uncategorized'),
    value: c.total,
  }));
  return <BarRows rows={rows} empty={empty} />;
}
