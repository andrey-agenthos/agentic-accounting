import { encodeChips, MONTH_BUCKETS, type ActionItemsSummary, type MonthBucket } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, toast } from '@sp/ui';
import { Link } from '@tanstack/react-router';
import { Mail } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { useMonthLabel } from '@/shared/month-select';
import type { ActionRow } from './definition';
import { TaskDue } from './task-due';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const LINK = 'rounded-sm font-medium text-fg underline-offset-2 hover:underline focus-visible:outline-2';

/**
 * The month's progress line (business 28.13.6, R-28.28): "Novembar 2026 · 120 preduzetnika · 57 završeno · 54 spremno za slanje
 * · 9 čeka izvod · 3 čeka preduzetnika · 6 čeka vas". Each bucket is a link: "Čeka vas" and "Spremno za slanje" filter this list,
 * "Čeka izvod" and "Čeka preduzetnika" open their pages (business R-30.12), "Završeno" the monthly overview on the entrepreneurs they count.
 */
export function MonthProgress({ month, onYours, onReady }: { month: NonNullable<ActionItemsSummary['month']>; onYours: () => void; onReady: () => void }) {
  const t = useT();
  const monthLabel = useMonthLabel();
  const link = (b: MonthBucket): ReactNode => {
    const label = t(`month_bucket.${b}` as MessageKey, { count: month.buckets[b] });
    if (month.buckets[b] === 0) return <span className="text-fg-muted">{label}</span>;
    if (b === 'yours') return <button type="button" className={LINK} onClick={onYours}>{label}</button>;
    if (b === 'ready') return <button type="button" className={LINK} onClick={onReady}>{label}</button>;
    if (b === 'waiting_sp') return <Link to="/waiting-entrepreneur" className={LINK}>{label}</Link>;
    if (b === 'waiting_statement') return <Link to="/waiting-statement" className={LINK}>{label}</Link>;
    const filter = encodeChips([{ field: 'bucket', op: 'in', value: [b] }]);
    return <Link to="/overview" search={{ month: month.period, filter }} className={LINK}>{label}</Link>;
  };
  return (
    <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[13px] text-fg-muted" aria-label={t('attention.progress.label')}>
      <span className="font-semibold text-fg">{t('attention.progress.total', { month: cap(monthLabel(month.period)), count: month.total })}</span>
      {MONTH_BUCKETS.map((b) => <Fragment key={b}><span aria-hidden>·</span>{link(b)}</Fragment>)}
    </p>
  );
}

/**
 * Routine in one line (business 28.13.5, R-28.25): the entrepreneurs whose only task is "ready to send", with the worst deadline
 * among them, "Pošalji svima" (the bulk send after a confirmation that names them) and "Prikaži" (their rows, filtered to Slanje).
 */
export function ReadyNotice({ rows, canSend, onShow, send }: {
  rows: readonly ActionRow[];
  canSend: boolean;
  onShow: () => void;
  send: (month: string, spIds: readonly string[]) => Promise<unknown>;
}) {
  const t = useT();
  const monthLabel = useMonthLabel();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  if (rows.length === 0) return null;
  const worst = [...rows].sort((a, b) => a.due.localeCompare(b.due))[0]!;
  const months = [...new Set(rows.map((r) => String(r.title_params['period'] ?? '')))].filter(Boolean);
  const confirm = async () => {
    setPending(true);
    try {
      for (const month of months) await send(month, rows.filter((r) => r.title_params['period'] === month).flatMap((r) => (r.sp_id ? [r.sp_id] : [])));
      toast(t('bulk.done', { count: rows.length }));
      setOpen(false);
    } finally { setPending(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px]">
      <Mail className="size-4 flex-none text-fg-muted" aria-hidden />
      <span className="font-medium">{t('attention.ready_notice', { count: rows.length })}</span>
      <span aria-hidden className="text-fg-muted">·</span>
      <TaskDue due={worst.due} severity={worst.severity} atRisk={worst.at_risk} />
      <div className="flex items-center gap-1.5 md:ml-2">
        {canSend ? <Button size="sm" onClick={() => setOpen(true)}>{t('attention.ready_send_all')}</Button> : null}
        <Button size="sm" variant="ghost" onClick={onShow}>{t('attention.ready_show')}</Button>
      </div>
      {open ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => { if (!o && !pending) setOpen(false); }}
          title={t('attention.ready_send_title')}
          description={t('attention.ready_send_body', { count: rows.length, month: cap(monthLabel(months[0] ?? '')) })}
          confirmLabel={t('attention.ready_send_all')}
          cancelLabel={t('common.cancel')}
          pending={pending}
          onConfirm={() => void confirm()}
        >
          <ul className="max-h-60 overflow-y-auto rounded-md border border-line px-3 py-2 text-[13px]">
            {[...rows].sort((a, b) => (a.sp_name ?? '').localeCompare(b.sp_name ?? '', 'bs')).map((r) => <li key={r.id} className="py-0.5">{r.sp_name}</li>)}
          </ul>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
