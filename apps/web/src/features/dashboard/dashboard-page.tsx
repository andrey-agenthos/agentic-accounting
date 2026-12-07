import { addMoney } from '@sp/domain';
import { useT } from '@sp/messages/react';
import { Code, DateText, Figure, Money, StatusBadge } from '@sp/ui';
import { Link } from '@tanstack/react-router';
import { invoicesOf, linesOf } from '@/mock/data';
import { INVOICE_STATUSES } from '../invoices/definition';
import { LimitBar } from '../overview/limit-bar';

const MONTHS_BA = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'avg', 'sep', 'okt', 'nov', 'dec'];

function Card({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-line bg-surface p-4 ${className ?? ''}`}>
      <h2 className="mb-3 text-[12px] font-semibold uppercase tracking-wide text-fg-faint">{title}</h2>
      {children}
    </section>
  );
}

export function DashboardPage({ spId }: { spId: string }) {
  const t = useT();
  const invoices = invoicesOf(spId);
  const lines = linesOf(spId);
  const real = invoices.filter((i) => i.status !== 'draft' && i.status !== 'cancelled');
  const income = addMoney('0.00', ...invoices.filter((i) => i.currency === 'BAM').map((i) => i.paid_amount));
  const expenses = addMoney('0.00', ...lines.filter((l) => l.direction === 'OUT').map((l) => l.amount.replace('-', '')));
  const open = real.filter((i) => i.status !== 'paid');
  const outstanding = addMoney('0.00', ...open.filter((i) => i.currency === 'BAM').map((i) => (Number(i.amount) - Number(i.paid_amount)).toFixed(2)));
  const overdue = open.filter((i) => i.status === 'overdue').length;
  const review = lines.filter((l) => l.resolution === 'REVIEW').length;
  const limit = Math.min(100, Math.round((Number(income) / 300000) * 100));

  const byMonth = MONTHS_BA.map((label, m) => ({
    label,
    value: real.filter((i) => Number(i.issued_at.slice(5, 7)) === m + 1 && i.currency === 'BAM').reduce((a, i) => a + Number(i.amount), 0),
  }));
  const max = Math.max(1, ...byMonth.map((b) => b.value));
  const recent = real.slice(-6).reverse();

  const kpi = (label: string, value: React.ReactNode, hint?: React.ReactNode) => (
    <Card title={label}>
      <div className="text-[19px] font-semibold leading-tight tracking-tight md:text-[24px]">{value}</div>
      {hint ? <div className="mt-1 text-[12.5px] text-fg-muted">{hint}</div> : null}
    </Card>
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-4 p-4 md:p-6">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight md:text-[22px]">{t('dashboard.title')}</h1>
          <p className="mt-0.5 text-[13px] text-fg-muted">{t('dashboard.subtitle')}</p>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {kpi(t('dashboard.income_ytd'), <Money amount={income} tone="in" />)}
          {kpi(t('dashboard.expenses_ytd'), <Money amount={expenses} />)}
          {kpi(t('dashboard.outstanding'), <Money amount={outstanding} />, overdue > 0 ? <span className="text-st-danger">{t('dashboard.overdue_hint', { count: overdue })}</span> : null)}
          {kpi(t('dashboard.review'), <Figure>{review}</Figure>)}
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <Card title={t('dashboard.monthly')} className="lg:col-span-2">
            <div className="flex h-44 items-stretch gap-1.5 md:gap-3">
              {byMonth.map((b) => (
                <div key={b.label} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                  <div className="flex w-full flex-1 items-end">
                    <div className="w-full rounded-t bg-accent/80 transition-all hover:bg-accent" style={{ height: `${(b.value / max) * 100}%` }} title={String(Math.round(b.value))} />
                  </div>
                  <span className="text-[11px] text-fg-faint">{b.label}</span>
                </div>
              ))}
            </div>
          </Card>
          <Card title={t('dashboard.limit')}>
            <div className="mb-2 text-[24px] font-semibold"><Figure>{limit}%</Figure></div>
            <LimitBar value={limit} />
            <p className="mt-2 text-[12.5px] text-fg-muted">{t('dashboard.limit_used', { percent: `${limit}%` })}</p>
          </Card>
        </div>
        <Card title={t('dashboard.recent')}>
          <ul className="divide-y divide-line">
            {recent.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 py-2.5 text-[13.5px]">
                <div className="min-w-0">
                  <div className="truncate font-medium">{i.customer}</div>
                  <div className="text-[12px] text-fg-faint"><Code>{i.number}</Code> · <DateText value={i.issued_at} /></div>
                </div>
                <div className="flex flex-none flex-col items-end gap-1">
                  <Money amount={i.amount} currency={i.currency} />
                  <StatusBadge tone={INVOICE_STATUSES[i.status]!.tone}>{t(INVOICE_STATUSES[i.status]!.label)}</StatusBadge>
                </div>
              </li>
            ))}
          </ul>
          <Link to="/sp/$spId/$section" params={{ spId, section: 'invoices' }} className="mt-2 inline-block text-[13px] font-medium text-accent hover:underline">{t('dashboard.see_all')}</Link>
        </Card>
      </div>
    </div>
  );
}
