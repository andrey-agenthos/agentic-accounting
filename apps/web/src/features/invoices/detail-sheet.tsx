import { useT } from '@sp/messages/react';
import { Button, DateText, Figure, Money, Sheet, SheetContent, StatusBadge } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { Download, Send } from 'lucide-react';
import { getInvoice } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { INVOICE_STATUSES } from './definition';

export function InvoiceDetailSheet({ spId, id, onClose }: { spId: string; id: string | undefined; onClose: () => void }) {
  const t = useT();
  const { data: inv } = useQuery({
    queryKey: ['sp', spId, 'invoice', id],
    queryFn: () => Promise.resolve(id ? { ...getInvoice(spId, id)! } : undefined),
    enabled: !!id,
  });
  const st = inv ? INVOICE_STATUSES[inv.status] : undefined;
  const remaining = inv ? (Number(inv.amount) - Number(inv.paid_amount)).toFixed(2) : '0.00';
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      {inv ? (
        <SheetContent
          title={<Figure>{inv.number}</Figure>}
          description={inv.customer}
          footer={
            <>
              <Button variant="secondary" className="flex-1"><Download />{t('invoices.detail_download')}</Button>
              <Button className="flex-1"><Send />{t('invoices.detail_send')}</Button>
            </>
          }
        >
          <DetailSection>
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[28px] font-semibold leading-none tracking-tight"><Money amount={inv.amount} currency={inv.currency} /></div>
                {Number(inv.paid_amount) > 0 && inv.status !== 'paid' ? (
                  <div className="mt-1.5 text-[12.5px] text-fg-muted">{t('invoices.detail_remaining')}: <Money amount={remaining} currency={inv.currency} /></div>
                ) : null}
              </div>
              {st ? <StatusBadge tone={st.tone}>{t(st.label)}</StatusBadge> : null}
            </div>
          </DetailSection>
          <DetailSection>
            <dl>
              <DetailRow label={t('invoices.detail_issued')}><DateText value={inv.issued_at} /></DetailRow>
              <DetailRow label={t('invoices.detail_due')}><DateText value={inv.due_at} /></DetailRow>
              {inv.paid_at ? <DetailRow label={t('invoices.detail_paid_on')}><DateText value={inv.paid_at} /></DetailRow> : null}
            </dl>
          </DetailSection>
          <DetailSection title={t('invoices.detail_lines')}>
            <ul className="flex flex-col divide-y divide-line">
              {inv.lines.map((l, i) => (
                <li key={i} className="flex items-start justify-between gap-4 py-2.5 text-[13.5px]">
                  <div className="min-w-0">
                    <div className="truncate">{l.description}</div>
                    <div className="mt-0.5 text-[12px] text-fg-faint"><Figure>{l.qty} × {l.unit_price}</Figure></div>
                  </div>
                  <Money amount={l.amount} currency={inv.currency} className="flex-none" />
                </li>
              ))}
            </ul>
            <div className="mt-1 flex items-center justify-between border-t border-line-strong pt-3 text-[14px] font-semibold">
              <span>{t('invoices.detail_total')}</span>
              <Money amount={inv.amount} currency={inv.currency} />
            </div>
          </DetailSection>
        </SheetContent>
      ) : null}
    </Sheet>
  );
}
