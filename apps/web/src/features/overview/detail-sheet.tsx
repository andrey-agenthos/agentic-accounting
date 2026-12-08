import { ApiError } from '@sp/api-client';
import type { ObligationRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, Figure, Money, Sheet, SheetContent, StatusBadge, toast, type StatusTone } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { fetchObligations, fetchOverviewRow, markObligationPaid } from '@/api';
import { todayIso } from '@/shared/dates';
import { DetailRow, DetailSection } from '../shared/detail';
import { LimitBar } from './limit-bar';
import { openLinesSearch } from '../firm-transactions/definition';
import { errorText } from '@/shared/error-text';

const STATE_TONE: Record<string, StatusTone> = { ready: 'success', review: 'warning', missing_statement: 'danger', emailed: 'sent' };
const OBLIGATION_TONE: Record<ObligationRow['status'], StatusTone> = { OPEN: 'warning', PAID: 'success', PAID_PARTLY: 'progress', WAIVED: 'neutral' };

function ObligationLine({ o, onPay }: { o: ObligationRow; onPay: (o: ObligationRow) => void }) {
  const t = useT();
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line py-2 last:border-b-0">
      <div className="min-w-0">
        <div className="text-[13.5px]">{t(`obligation.kind.${o.kind}`)} <span className="text-fg-faint">· {o.period}</span></div>
        <div className="text-[12px] text-fg-muted">
          {t('obligation.due', { date: o.due_date })}
          {o.days_late > 0 ? <span className="ml-2 text-st-danger">{t('obligation.late', { days: o.days_late })}</span> : null}
        </div>
      </div>
      <div className="flex flex-none items-center gap-2">
        <div className="text-right">
          <Money amount={o.amount} />
          <div><StatusBadge tone={OBLIGATION_TONE[o.status]}>{t(`obligation.status.${o.status}`)}</StatusBadge></div>
        </div>
        {o.status === 'OPEN' || o.status === 'PAID_PARTLY' ? <Button size="sm" variant="secondary" onClick={() => onPay(o)}>{t('obligation.mark_paid')}</Button> : null}
      </div>
    </div>
  );
}

export function OverviewDetailSheet({ id, month, onClose }: { id: string | undefined; month: string; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [paying, setPaying] = useState<ObligationRow | null>(null);
  const row = useQuery({ queryKey: ['firm', 'overview', month, 'row', id], queryFn: () => fetchOverviewRow(id!, month), enabled: !!id });
  const obligations = useQuery({ queryKey: ['sp', id, 'obligations', month], queryFn: () => fetchObligations(id!, month), enabled: !!id });
  const pay = useMutation({
    mutationFn: (o: ObligationRow) => markObligationPaid(id!, o, todayIso()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['firm'] });
      void qc.invalidateQueries({ queryKey: ['sp', id] });
      toast.success(t('invoices.paid_recorded'));
      setPaying(null);
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const r = row.data;
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      {r ? (
        <SheetContent
          title={r.name}
          description={r.owner}
          footer={
            <>
              <Button asChild variant="secondary" className="flex-1">
                <Link to="/email-run" search={{ month, item: r.id }}>{t('overview.detail_open_email_run')}</Link>
              </Button>
              <Button asChild className="flex-1">
                <Link to="/sp/$spId/$section" params={{ spId: r.id, section: 'dashboard' }}>{t('overview.detail_open_sp')}<ArrowRight /></Link>
              </Button>
            </>
          }
        >
          <DetailSection>
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[12px] text-fg-muted">{t('overview.col.total')}</div>
                <div className="text-[28px] font-semibold leading-tight"><Money amount={r.total_due} /></div>
              </div>
              <StatusBadge tone={STATE_TONE[r.state] ?? 'neutral'}>{t(`overview_state.${r.state}`)}</StatusBadge>
            </div>
            {r.review_count > 0 ? (
              <div className="mt-2 flex items-center justify-between gap-3 text-[13px]">
                <span className="text-st-warning">{t('overview.detail_review', { count: r.review_count })}</span>
                <Link to="/bank-transactions" search={openLinesSearch(r.id)} className="flex flex-none items-center gap-1 font-medium text-fg-muted hover:text-fg">
                  {t('overview.detail_resolve')}<ArrowRight className="size-3.5" />
                </Link>
              </div>
            ) : null}
            {r.changed_after_send ? <p className="mt-2 text-[13px] text-st-warning">{t('overview.changed_after_send')}</p> : null}
          </DetailSection>
          <DetailSection title={t('overview.detail_breakdown')}>
            <dl>
              <DetailRow label={t('overview.col.income')}><Money amount={r.income} tone="in" /></DetailRow>
              <DetailRow label={t('overview.col.expenses')}><Money amount={r.expenses} /></DetailRow>
              <DetailRow label={t('overview.col.issued')}><Figure>{r.invoices_issued} / {r.invoices_paid}</Figure></DetailRow>
              <DetailRow label={t('overview.detail_arrears')}><Money amount={r.arrears} /></DetailRow>
            </dl>
          </DetailSection>
          <DetailSection title={t('overview.detail_obligations')}>
            {obligations.data && obligations.data.length > 0 ? (
              obligations.data.map((o) => <ObligationLine key={o.id} o={o} onPay={setPaying} />)
            ) : (
              <p className="text-[13px] text-fg-muted">{t('obligation.empty')}</p>
            )}
          </DetailSection>
          <DetailSection title={t('overview.detail_statements')}>
            <dl>
              <DetailRow label={t('overview.col.statements')}>
                {r.statements_through ? <span>{t('overview.statements_to', { date: r.statements_through })}</span> : <span className="text-st-danger">{t('overview.statements_missing')}</span>}
              </DetailRow>
              <DetailRow label={t('overview.detail_email')}>
                <StatusBadge tone={r.email_status === 'SENT' ? 'sent' : r.email_status === 'FAILED' ? 'danger' : 'neutral'}>{t(`email_status.${r.email_status}`)}</StatusBadge>
                {r.email_sent_at ? <DateText value={r.email_sent_at} /> : null}
              </DetailRow>
            </dl>
          </DetailSection>
          <DetailSection title={t('overview.col.limit')}>
            <LimitBar value={r.limit_percent} />
          </DetailSection>
          <ConfirmDialog
            open={!!paying}
            onOpenChange={(o) => !o && setPaying(null)}
            title={t('obligation.mark_paid')}
            description={paying ? (
              <>{t(`obligation.kind.${paying.kind}`)} · {paying.period}: <Money amount={paying.remaining} /></>
            ) : null}
            confirmLabel={t('obligation.mark_paid')}
            cancelLabel={t('common.cancel')}
            pending={pay.isPending}
            onConfirm={() => paying && pay.mutate(paying)}
          />
        </SheetContent>
      ) : null}
    </Sheet>
  );
}
