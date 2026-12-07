import { useT } from '@sp/messages/react';
import { Button, Figure, Money, Sheet, SheetContent, StatusBadge } from '@sp/ui';
import { Link } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { getOverviewRow } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { LimitBar } from './limit-bar';

export function OverviewDetailSheet({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const t = useT();
  const r = id ? getOverviewRow(id) : undefined;
  const tone = { ready: 'success', review: 'warning', missing_statement: 'danger', emailed: 'sent' } as const;
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      {r ? (
        <SheetContent
          title={r.name}
          description={r.owner}
          footer={
            <Button asChild className="flex-1">
              <Link to="/sp/$spId/$section" params={{ spId: r.id, section: 'dashboard' }}>{t('overview.detail_open_sp')}<ArrowRight /></Link>
            </Button>
          }
        >
          <DetailSection>
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[12px] text-fg-muted">{t('overview.col.total')}</div>
                <div className="text-[28px] font-semibold leading-tight"><Money amount={r.total_due} /></div>
              </div>
              <StatusBadge tone={tone[r.state]}>{t(`overview_state.${r.state}`)}</StatusBadge>
            </div>
            {r.review_count > 0 ? <p className="mt-2 text-[13px] text-st-warning">{t('overview.detail_review', { count: r.review_count })}</p> : null}
          </DetailSection>
          <DetailSection title={t('overview.detail_breakdown')}>
            <dl>
              <DetailRow label={t('overview.col.income')}><Money amount={r.income} tone="in" /></DetailRow>
              <DetailRow label={t('overview.col.expenses')}><Money amount={r.expenses} /></DetailRow>
              <DetailRow label={t('overview.col.contributions')}><Money amount={r.contributions} /></DetailRow>
              <DetailRow label={t('overview.col.tax')}><Money amount={r.income_tax} /></DetailRow>
              <DetailRow label={t('overview.col.fee')}><Money amount={r.service_fee} /></DetailRow>
              <DetailRow label={t('overview.col.issued')}><Figure>{r.invoices_issued} / {r.invoices_paid}</Figure></DetailRow>
            </dl>
          </DetailSection>
          <DetailSection title={t('overview.col.limit')}>
            <LimitBar value={r.limit_progress} />
          </DetailSection>
        </SheetContent>
      ) : null}
    </Sheet>
  );
}
