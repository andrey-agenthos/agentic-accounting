import { useT } from '@sp/messages/react';
import { Button, Code, DateText, Figure, Money, Percent, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { confirmLine, getInvoice, getLine, setLineResolution } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { RESOLUTIONS } from './definition';

export function StatementDetailSheet({ spId, id, onClose }: { spId: string; id: string | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { data: line } = useQuery({
    queryKey: ['sp', spId, 'line', id],
    queryFn: () => Promise.resolve(id ? { ...getLine(spId, id)! } : undefined),
    enabled: !!id,
  });
  const done = () => void qc.invalidateQueries({ queryKey: ['sp', spId] });
  const confirm = useMutation({ mutationFn: () => confirmLine(spId, id!), onSuccess: () => { done(); toast.success(t('statements.confirmed')); onClose(); } });
  const reject = useMutation({ mutationFn: () => setLineResolution(spId, id!, 'NO_SUGGESTION'), onSuccess: () => { done(); onClose(); } });
  const res = line ? RESOLUTIONS[line.resolution] : undefined;
  const reviewable = line?.resolution === 'REVIEW';
  const matchedInvoice = line?.matched ? getInvoice(spId, line.matched) : undefined;
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      {line ? (
        <SheetContent
          title={line.counterparty}
          description={<DateText value={line.posted_at} />}
          footer={
            reviewable ? (
              <>
                <Button variant="secondary" className="flex-1" disabled={reject.isPending} onClick={() => reject.mutate()}><X />{t('statements.detail_reject')}</Button>
                <Button className="flex-1" disabled={confirm.isPending} onClick={() => confirm.mutate()}><Check />{t('statements.detail_confirm')}</Button>
              </>
            ) : undefined
          }
        >
          <DetailSection>
            <div className="flex items-end justify-between gap-3">
              <div className="text-[28px] font-semibold leading-none tracking-tight">
                <Money amount={line.amount} currency={line.currency} tone="auto" />
              </div>
              {res ? <StatusBadge tone={res.tone}>{t(res.label)}</StatusBadge> : null}
            </div>
          </DetailSection>
          <DetailSection title={t('statements.detail_raw')}>
            <dl>
              <DetailRow label={t('statements.col.description')}><span className="text-left">{line.description}</span></DetailRow>
              <DetailRow label={t('statements.col.reference')}><Code>{line.reference}</Code></DetailRow>
              <DetailRow label={t('statements.col.statement')}><Code>{line.statement}</Code></DetailRow>
            </dl>
          </DetailSection>
          <DetailSection title={t('statements.detail_suggestion')}>
            {matchedInvoice ? (
              <div className="rounded-md border border-line bg-subtle p-3">
                <div className="flex items-center justify-between gap-3">
                  <Figure className="text-[14px] font-semibold">{matchedInvoice.number}</Figure>
                  <Money amount={matchedInvoice.amount} currency={matchedInvoice.currency} />
                </div>
                <div className="mt-0.5 text-[13px] text-fg-muted">{matchedInvoice.customer}</div>
                <div className="mt-2 flex items-center justify-between text-[12.5px] text-fg-muted">
                  <span>{t('statements.col.confidence')}</span>
                  <Percent value={line.confidence} />
                </div>
              </div>
            ) : (
              <p className="text-[13px] text-fg-muted">{t('statements.not_matched')}</p>
            )}
          </DetailSection>
        </SheetContent>
      ) : null}
    </Sheet>
  );
}
