import { ApiError } from '@sp/api-client';
import type { InvoiceDetail } from '@sp/contracts';
import { addMoney, mulMoney, parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DatePicker, Dialog, DialogContent, Field, Input, Money, RadioGroup, RadioItem, Textarea, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createCreditNote, fetchInvoice, updateCreditNote } from '@/api';
import { todayIso } from '@/shared/dates';
import { errorText } from '@/shared/error-text';

const dot = (v: string) => v.trim().replace(',', '.');

/** Quantities of an existing note per line of its invoice, when each of its lines is one of them (else null: it credits "the rest"). */
function noteQuantities(invoice: InvoiceDetail, note: InvoiceDetail): string[] | null {
  const qty = invoice.lines.map(() => '');
  for (const l of note.lines) {
    const i = invoice.lines.findIndex((o, k) => !qty[k] && o.description === l.description && o.unit_price === l.unit_price);
    if (i < 0) return null;
    qty[i] = l.quantity.replace('.', ',');
  }
  return qty;
}

function CreditForm({ spId, invoice, note, onClose, onCreated }: { spId: string; invoice: InvoiceDetail; note?: InvoiceDetail | undefined; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const prefill = note ? noteQuantities(invoice, note) : null;
  const wholeNow = note ? addMoney(invoice.net_amount, note.amount) : invoice.net_amount;
  const [mode, setMode] = useState<'whole' | 'partial'>(prefill && note && note.amount !== wholeNow ? 'partial' : 'whole');
  const [issued, setIssued] = useState(note?.issued_at ?? todayIso());
  const [reason, setReason] = useState(note?.notes ?? '');
  /** Quantity to credit per line (the unit price stays the invoice's). */
  const [qty, setQty] = useState<string[]>(prefill ?? invoice.lines.map(() => ''));
  const chosen = invoice.lines.map((l, i) => ({ l, q: dot(qty[i] ?? '') })).filter((x) => /^\d+(\.\d{1,3})?$/.test(x.q) && Number(x.q) > 0);
  const partialTotal = addMoney('0.00', ...chosen.map((x) => mulMoney(x.l.unit_price, x.q)));
  const create = useMutation({
    mutationFn: () => {
      const body = {
        issued_at: issued,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(mode === 'partial' ? { lines: chosen.map((x) => ({ description: x.l.description, quantity: x.q, ...(x.l.unit ? { unit: x.l.unit } : {}), unit_price: parseMoneyInput(x.l.unit_price) ?? x.l.unit_price })) } : {}),
      };
      return note ? updateCreditNote(spId, note, body) : createCreditNote(spId, invoice, body);
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      toast.success(t(note ? 'invoices.credit_updated' : 'invoices.credit_created'));
      if (!note) onCreated(saved.id);
      onClose();
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const disabled = create.isPending || !issued || (mode === 'partial' && chosen.length === 0);
  return (
    <DialogContent
      width="md"
      title={note ? t('credit_note.edit_title', { number: note.number ?? '' }) : t('credit_note.title')}
      description={<>{t('credit_note.creditable')}: <Money amount={wholeNow} currency={invoice.currency} /></>}
      footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button disabled={disabled} onClick={() => create.mutate()}>{t(note ? 'common.save' : 'credit_note.submit')}</Button></>}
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

/** Correcting a credit note: the same form on the invoice it corrects, prefilled with the note. */
export function CreditNoteEditDialog({ spId, note, onClose }: { spId: string; note: InvoiceDetail | null; onClose: () => void }) {
  const origId = note?.credit_of?.id;
  const { data: invoice } = useQuery({ queryKey: ['sp', spId, 'invoice', origId], queryFn: () => fetchInvoice(spId, origId!), enabled: !!origId });
  if (!note || !invoice) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <CreditForm key={`${note.id}:${note.version}`} spId={spId} invoice={invoice} note={note} onClose={onClose} onCreated={() => undefined} />
    </Dialog>
  );
}
