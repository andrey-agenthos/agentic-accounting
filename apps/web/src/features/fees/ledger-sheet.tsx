import type { FeeLedgerItem } from '@sp/contracts';
import { formatDate, formatMoney } from '@sp/domain';
import { useT } from '@sp/messages/react';
import {
  Button, DateText, Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, Input, Money, Sheet, SheetContent, StatusBadge, toast,
} from '@sp/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { MoreHorizontal, Plus, Undo2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { fetchFeeLedger, unmarkObligationPaid, waiveObligation } from '@/api';
import { errorText } from '@/shared/error-text';
import { useMonthLabel } from '@/shared/month-select';
import { DetailRow, DetailSection } from '../shared/detail';
import { FEES_KEY, FEE_STATE_STATUS } from './definition';

/** The entrepreneur's fee ledger, "Kartica naknade" (business 29.8): every charge with its payments, newest first. */
export function LedgerSheet({ spId, onClose, onRecord, onChanged }: { spId: string | undefined; onClose: () => void; onRecord: () => void; onChanged: () => void }) {
  const t = useT();
  const label = useMonthLabel();
  const [waiving, setWaiving] = useState<FeeLedgerItem | null>(null);
  const ledger = useQuery({ queryKey: [...FEES_KEY, 'ledger', spId], queryFn: () => fetchFeeLedger(spId!), enabled: !!spId });
  const undo = useMutation({
    mutationFn: (i: FeeLedgerItem) => unmarkObligationPaid(spId!, { id: i.obligation_id, version: i.version }),
    onSuccess: () => { onChanged(); toast.success(t('fees.undo_done')); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const l = ledger.data;
  return (
    <Sheet open={!!spId} onOpenChange={(o) => !o && onClose()}>
      {l ? (
        <SheetContent
          title={l.sp_name}
          description={t('fees.ledger')}
          footer={
            <>
              <Button variant="secondary" asChild>
                <Link to="/sp/$spId/$section" params={{ spId: l.sp_id, section: l.current_fee ? 'dashboard' : 'settings' }}>
                  {t(l.current_fee ? 'fees.open_sp' : 'fees.set_fee')}
                </Link>
              </Button>
              <Button className="flex-1" disabled={Number(l.totals.owed) <= 0} onClick={onRecord}><Plus />{t('fees.record_payment')}</Button>
            </>
          }
        >
          <DetailSection>
            <dl>
              <DetailRow label={t('fees.current_fee')}>
                {l.current_fee
                  ? (l.current_fee.from_month
                    ? t('fees.current_fee_from', { amount: formatMoney(l.current_fee.amount), month: label(l.current_fee.from_month) })
                    : t('fees.current_fee_monthly', { amount: formatMoney(l.current_fee.amount) }))
                  : <span className="text-fg-faint">{t('fees.no_fee')}</span>}
              </DetailRow>
              <DetailRow label={t('fees.total_charged')}><Money amount={l.totals.charged} /></DetailRow>
              <DetailRow label={t('fees.total_paid')}><Money amount={l.totals.paid} /></DetailRow>
              {Number(l.totals.waived) > 0 ? <DetailRow label={t('fees.total_waived')}><Money amount={l.totals.waived} /></DetailRow> : null}
              <DetailRow label={<span className="font-semibold text-fg">{t('fees.total_owed')}</span>}>
                <span className={Number(l.totals.owed) > 0 ? 'font-semibold text-st-danger' : 'font-semibold'}><Money amount={l.totals.owed} /></span>
              </DetailRow>
            </dl>
          </DetailSection>
          <DetailSection title={t('fees.ledger_title')}>
            {l.items.length === 0 ? <p className="py-2 text-[13px] text-fg-faint">{t('fees.ledger_empty')}</p> : (
              <ol className="divide-y divide-line">
                {l.items.map((i) => {
                  const st = FEE_STATE_STATUS[i.state]!;
                  const open = i.state !== 'WAIVED' && Number(i.paid_amount) < Number(i.amount);
                  const manual = i.payments.some((p) => p.source === 'MANUAL');
                  return (
                    <li key={i.obligation_id} className="py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-medium capitalize">{label(i.period)}</span>
                        <StatusBadge tone={st.tone}>{t(st.label)}</StatusBadge>
                        <span className="ml-auto text-[12px] text-fg-muted">{t('fees.balance', { amount: formatMoney(i.balance) })}</span>
                        {open || manual ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon-sm" aria-label={t('common.more')}><MoreHorizontal /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {manual ? <DropdownMenuItem disabled={undo.isPending} onSelect={() => undo.mutate(i)}><Undo2 />{t('fees.undo_payment')}</DropdownMenuItem> : null}
                              {open ? <DropdownMenuItem onSelect={() => setWaiving(i)}><XCircle />{t('fees.waive')}</DropdownMenuItem> : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-[12.5px] text-fg-muted">
                        {t('fees.charge_line', { amount: formatMoney(i.amount), date: formatDate(i.due_date) })}
                      </div>
                      {i.waived_reason ? <div className="mt-0.5 text-[12.5px] text-fg-muted">{t('fees.waived_reason', { reason: i.waived_reason })}</div> : null}
                      {i.payments.length > 0 ? (
                        <ul className="mt-1.5 flex flex-col gap-1">
                          {i.payments.map((p) => (
                            <li key={p.id} className="flex items-baseline gap-2 text-[12.5px]">
                              <DateText value={p.paid_on} className="text-fg-muted" />
                              <span className="text-fg-faint">{t(p.source === 'STATEMENT' ? 'fees.payment_statement' : 'fees.payment_manual')}</span>
                              {p.note ? <span className="min-w-0 truncate text-fg-faint">· {p.note}</span> : null}
                              <span className="ml-auto"><Money amount={p.amount} tone="in" /></span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </DetailSection>
          {waiving ? <WaiveDialog spId={l.sp_id} item={waiving} onClose={() => setWaiving(null)} onDone={onChanged} /> : null}
        </SheetContent>
      ) : null}
    </Sheet>
  );
}

function WaiveDialog({ spId, item, onClose, onDone }: { spId: string; item: FeeLedgerItem; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const label = useMonthLabel();
  const [reason, setReason] = useState('');
  const waive = useMutation({
    mutationFn: () => waiveObligation(spId, { id: item.obligation_id, version: item.version }, reason.trim()),
    onSuccess: () => { onDone(); toast.success(t('fees.waive_done')); onClose(); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="sm"
        title={t('fees.waive_title', { month: label(item.period) })}
        description={t('fees.waive_body')}
        footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button variant="danger" disabled={!reason.trim() || waive.isPending} onClick={() => waive.mutate()}>{t('fees.waive')}</Button></>}
      >
        <Field label={t('fees.waive_reason')}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
      </DialogContent>
    </Dialog>
  );
}
