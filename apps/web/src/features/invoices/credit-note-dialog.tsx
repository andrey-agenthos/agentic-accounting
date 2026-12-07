import { ApiError } from '@sp/api-client';
import type { InvoiceDetail } from '@sp/contracts';
import { addMoney, mulMoney, parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DatePicker, Dialog, DialogContent, Field, Input, Money, RadioGroup, RadioItem, Textarea, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createCreditNote } from '@/api';
import { todayIso } from '@/shared/dates';

const dot = (v: string) => v.trim().replace(',', '.');

function CreditForm({ spId, invoice, onClose, onCreated }: { spId: string; invoice: InvoiceDetail; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'whole' | 'partial'>('whole');
  const [issued, setIssued] = useState(todayIso());
  const [reason, setReason] = useState('');
  /** Quantity to credit per line (the unit price stays the invoice's). */
  const [qty, setQty] = useState<string[]>(invoice.lines.map(() => ''));
  const chosen = invoice.lines.map((l, i) => ({ l, q: dot(qty[i] ?? '') })).filter((x) => /^\d+(\.\d{1,3})?$/.test(x.q) && Number(x.q) > 0);
  const partialTotal = addMoney('0.00', ...chosen.map((x) => mulMoney(x.l.unit_price, x.q)));
  const create = useMutation({
    mutationFn: () => createCreditNote(spId, invoice, {
      issued_at: issued,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
      ...(mode === 'partial' ? { lines: chosen.map((x) => ({ description: x.l.description, quantity: x.q, ...(x.l.unit ? { unit: x.l.unit } : {}), unit_price: parseMoneyInput(x.l.unit_price) ?? x.l.unit_price })) } : {}),
    }),
    onSuccess: (note) => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t('invoices.credit_created')); onCreated(note.id); onClose(); },
    onError: (e) => toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')),
  });
  const disabled = create.isPending || !issued || (mode === 'partial' && chosen.length === 0);
  return (
    <DialogContent
      width="md"
      title={t('credit_note.title')}
      description={<>{t('credit_note.creditable')}: <Money amount={invoice.net_amount} currency={invoice.currency} /></>}
      footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button disabled={disabled} onClick={() => create.mutate()}>{t('credit_note.submit')}</Button></>}
    >
      <div className="flex flex-col gap-4">
        <RadioGroup value={mode} onValueChange={(v) => setMode(v as 'whole' | 'partial')} className="flex flex-col gap-2">
          {(['whole', 'partial'] as const).map((m) => (
            <label key={m} className="flex items-center gap-2 text-[13.5px]"><RadioItem value={m} />{t(`credit_note.${m}` as MessageKey)}</label>
          ))}
        </RadioGroup>
        {mode === 'partial' ? (
          <div className="flex flex-col gap-2">
            <div className="text-[12px] font-medium text-fg-muted">{t('credit_note.lines')}</div>
            {invoice.lines.map((l, i) => (
              <div key={l.position} className="grid grid-cols-[1fr_90px] items-end gap-2 rounded-md border border-line bg-subtle p-3">
                <div className="min-w-0 text-[13.5px]"><div className="truncate">{l.description}</div><div className="text-[12px] text-fg-faint">{l.quantity} × {l.unit_price}</div></div>
                <Field label={t('invoice_form.qty')}><Input inputMode="decimal" className="text-right font-figures" value={qty[i] ?? ''} placeholder="0" onChange={(e) => setQty(qty.map((q, j) => (j === i ? e.target.value : q)))} /></Field>
              </div>
            ))}
            <div className="text-right text-[13.5px] font-semibold"><Money amount={partialTotal} currency={invoice.currency} /></div>
          </div>
        ) : null}
        <Field label={t('credit_note.issued')}><DatePicker value={issued} onChange={setIssued} placeholder={t('filter.from')} /></Field>
        <Field label={t('credit_note.reason')}><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </DialogContent>
  );
}

/** "Knjižno odobrenje": the whole remaining amount or chosen quantities per line (business 17.2.5a). */
export function CreditNoteDialog({ spId, invoice, onClose, onCreated }: { spId: string; invoice: InvoiceDetail | null; onClose: () => void; onCreated: (id: string) => void }) {
  if (!invoice) return null;
  return <Dialog open onOpenChange={(o) => !o && onClose()}><CreditForm spId={spId} invoice={invoice} onClose={onClose} onCreated={onCreated} /></Dialog>;
}
