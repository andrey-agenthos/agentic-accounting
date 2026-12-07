import { ApiError } from '@sp/api-client';
import { canPay, canSetStatus, isEditable, type InvoiceDetail, type ManualStatus } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import {
  Button, ConfirmDialog, DateText, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  Figure, Money, Sheet, SheetContent, StatusBadge, toast,
} from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { deleteInvoice, deleteInvoicePayment, fetchInvoice, setInvoiceStatus } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { INVOICE_STATUSES } from './definition';
import { OverdueBadge } from './overdue-badge';
import { PayDialog } from './pay-dialog';
import { ReasonDialog } from './reason-dialog';

type Dialogs = { kind: 'pay' } | { kind: 'reason'; target: 'CANCELLED' | 'DECLINED' } | { kind: 'delete' } | { kind: 'payment'; id: string } | null;

export function InvoiceDetailSheet({ spId, id, onClose, onEdit }: { spId: string; id: string | undefined; onClose: () => void; onEdit: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const { data: inv } = useQuery({ queryKey: ['sp', spId, 'invoice', id], queryFn: () => fetchInvoice(spId, id!), enabled: !!id });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['sp', spId] });
  const fail = (e: unknown) => { toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')); setDialog(null); };
  const change = useMutation({
    mutationFn: (status: ManualStatus) => setInvoiceStatus(spId, inv!, status),
    onSuccess: () => { refresh(); toast(t('invoices.status_changed')); },
    onError: fail,
  });
  const removePayment = useMutation({
    mutationFn: (paymentId: string) => deleteInvoicePayment(spId, inv!.id, paymentId),
    onSuccess: () => { refresh(); setDialog(null); toast(t('invoices.status_changed')); },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => deleteInvoice(spId, inv!.id),
    onSuccess: () => { qc.removeQueries({ queryKey: ['sp', spId, 'invoice', id] }); refresh(); setDialog(null); toast.success(t('invoices.deleted')); onClose(); },
    onError: fail,
  });

  const st = inv ? INVOICE_STATUSES[inv.status] : undefined;
  const hasPayments = (inv?.payments.length ?? 0) > 0;
  const can = (to: ManualStatus) => !!inv && canSetStatus(inv.status, to, hasPayments);
  const progress = inv && Number(inv.amount) > 0 ? Math.min(100, (Number(inv.paid_amount) / Number(inv.amount)) * 100) : 0;
  const primary = inv ? primaryAction(inv, can) : undefined;

  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {inv ? (
          <SheetContent
            title={<Figure>{inv.number ?? t('invoices.number_draft')}</Figure>}
            description={inv.customer}
            actions={isEditable(inv.status, hasPayments) ? <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => onEdit(inv.id)}><Pencil /></Button> : undefined}
            footer={
              <>
                {primary ? (
                  <Button className="flex-1" disabled={change.isPending} onClick={() => (primary.kind === 'pay' ? setDialog({ kind: 'pay' }) : change.mutate(primary.status))}>{t(primary.label)}</Button>
                ) : null}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button variant="secondary" size="icon" aria-label={t('common.more')}><MoreHorizontal /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent>
                    {can('SENT') && primary?.label !== 'invoices.detail_mark_sent' ? <DropdownMenuItem onSelect={() => change.mutate('SENT')}>{t('invoices.detail_mark_sent')}</DropdownMenuItem> : null}
                    {canPay(inv.status, inv.type) && primary?.kind !== 'pay' ? <DropdownMenuItem onSelect={() => setDialog({ kind: 'pay' })}>{t('invoices.detail_mark_paid')}</DropdownMenuItem> : null}
                    {can('ISSUED') && inv.status !== 'DRAFT' ? <DropdownMenuItem onSelect={() => change.mutate('ISSUED')}>{t('invoices.detail_reopen')}</DropdownMenuItem> : null}
                    {can('DECLINED') ? <DropdownMenuItem onSelect={() => setDialog({ kind: 'reason', target: 'DECLINED' })}>{t('invoices.detail_decline')}</DropdownMenuItem> : null}
                    {can('CANCELLED') ? <DropdownMenuItem onSelect={() => setDialog({ kind: 'reason', target: 'CANCELLED' })}>{t('invoices.detail_cancel')}</DropdownMenuItem> : null}
                    {inv.status === 'DRAFT' ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => setDialog({ kind: 'delete' })}><Trash2 />{t('invoices.detail_delete')}</DropdownMenuItem>
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            }
          >
            <DetailSection>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="text-[28px] font-semibold leading-none tracking-tight"><Money amount={inv.amount} currency={inv.currency} /></div>
                  {inv.amount_bam && inv.currency !== 'BAM' ? <div className="mt-1.5 text-[12.5px] text-fg-muted">≈ <Money amount={inv.amount_bam} currency="BAM" /></div> : null}
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  {st ? <StatusBadge tone={st.tone}>{t(st.label)}</StatusBadge> : null}
                  <OverdueBadge days={inv.overdue_days} />
                </div>
              </div>
              {Number(inv.paid_amount) > 0 ? (
                <div className="mt-3">
                  <div className="h-1.5 overflow-hidden rounded-full bg-subtle" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full bg-st-success" style={{ width: `${progress}%` }} />
                  </div>
                  <div className="mt-1.5 flex justify-between text-[12.5px] text-fg-muted">
                    <span>{t('invoices.col.paid')}: <Money amount={inv.paid_amount} currency={inv.currency} /></span>
                    <span>{t('invoices.detail_open')}: <Money amount={inv.open_amount} currency={inv.currency} /></span>
                  </div>
                </div>
              ) : null}
            </DetailSection>
            <DetailSection>
              <dl>
                <DetailRow label={t('invoices.col.customer')}>{inv.customer}</DetailRow>
                <DetailRow label={t('invoices.detail_issued')}><DateText value={inv.issued_at} /></DetailRow>
                <DetailRow label={t('invoices.detail_due')}><DateText value={inv.due_at} /></DetailRow>
                {inv.paid_at ? <DetailRow label={t('invoices.detail_paid_on')}><DateText value={inv.paid_at} /></DetailRow> : null}
                {inv.status_reason ? <DetailRow label={t('invoices.detail_reason')}>{inv.status_reason}</DetailRow> : null}
              </dl>
            </DetailSection>
            <DetailSection title={t('invoices.detail_lines')}>
              <ul className="flex flex-col divide-y divide-line">
                {inv.lines.map((l) => (
                  <li key={l.position} className="flex items-start justify-between gap-4 py-2.5 text-[13.5px]">
                    <div className="min-w-0">
                      <div className="truncate">{l.description}</div>
                      <div className="mt-0.5 text-[12px] text-fg-faint"><Figure>{l.quantity} × {l.unit_price}</Figure></div>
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
            {inv.type === 'INVOICE' && inv.status !== 'DRAFT' ? (
              <DetailSection title={t('invoices.detail_payments')}>
                {inv.payments.length === 0 ? (
                  <p className="text-[13px] text-fg-muted">{t('invoices.detail_no_payments')}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-line">
                    {inv.payments.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-[13.5px]">
                        <div>
                          <DateText value={p.paid_on} />
                          <span className="ml-2 text-[12px] text-fg-faint">{t(p.source === 'MANUAL' ? 'invoices.payment_manual' : 'invoices.payment_statement')}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Money amount={p.amount} currency={inv.currency} />
                          {p.source === 'MANUAL' ? (
                            <Button variant="ghost" size="icon-sm" aria-label={t('invoices.payment_remove')} onClick={() => setDialog({ kind: 'payment', id: p.id })}><Trash2 /></Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </DetailSection>
            ) : null}
            {inv.notes ? <DetailSection title={t('invoices.detail_notes')}><p className="whitespace-pre-wrap text-[13.5px]">{inv.notes}</p></DetailSection> : null}
          </SheetContent>
        ) : null}
      </Sheet>
      <PayDialog spId={spId} invoice={inv && dialog?.kind === 'pay' ? inv : null} onClose={() => setDialog(null)} />
      <ReasonDialog spId={spId} invoice={inv && dialog?.kind === 'reason' ? inv : null} target={dialog?.kind === 'reason' ? dialog.target : 'CANCELLED'} onClose={() => setDialog(null)} />
      <ConfirmDialog
        open={dialog?.kind === 'delete'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('invoices.delete_title')}
        description={t('invoices.delete_body')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
      <ConfirmDialog
        open={dialog?.kind === 'payment'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('invoices.payment_remove_title')}
        description={t('invoices.payment_remove_body')}
        confirmLabel={t('invoices.payment_remove')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={removePayment.isPending}
        onConfirm={() => dialog?.kind === 'payment' && removePayment.mutate(dialog.id)}
      />
    </>
  );
}

/** The main footer action by state (business 17.1.4): issue a draft, send an issued one, collect on an open one. */
function primaryAction(inv: InvoiceDetail, can: (to: ManualStatus) => boolean): { kind: 'pay'; label: MessageKey } | { kind: 'status'; status: ManualStatus; label: MessageKey } | undefined {
  if (inv.status === 'DRAFT') return { kind: 'status', status: 'ISSUED', label: 'invoices.detail_issue' };
  if (can('SENT')) return { kind: 'status', status: 'SENT', label: 'invoices.detail_mark_sent' };
  if (canPay(inv.status, inv.type)) return { kind: 'pay', label: 'invoices.detail_mark_paid' };
  if (inv.status === 'CANCELLED' || inv.status === 'DECLINED') return { kind: 'status', status: 'ISSUED', label: 'invoices.detail_reopen' };
  return undefined;
}
