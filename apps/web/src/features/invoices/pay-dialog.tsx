import { ApiError } from '@sp/api-client';
import type { InvoiceRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DatePicker, Dialog, DialogContent, Field, Input, Money, Switch, toast } from '@sp/ui';
import { parseMoneyInput } from '@sp/domain';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { recordInvoicePayment } from '@/api';
import { todayIso } from '@/shared/dates';

function Body({ spId, invoice, onClose }: { spId: string; invoice: Pick<InvoiceRow, 'id' | 'version' | 'open_amount' | 'currency'>; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [paidOn, setPaidOn] = useState(todayIso());
  const [amount, setAmount] = useState(invoice.open_amount.replace('.', ','));
  const [error, setError] = useState<string>();
  const [addToBook, setAddToBook] = useState(true);
  const pay = useMutation({
    mutationFn: () => {
      const parsed = parseMoneyInput(amount);
      if (!parsed) throw new ApiError(400, 'VALIDATION_FAILED', 'invoice_form.err_price', undefined, undefined, undefined);
      return recordInvoicePayment(spId, invoice, paidOn, parsed, addToBook);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      toast.success(t('invoices.paid_recorded'));
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED') return setError(t((e.fieldErrors?.['amount'] ?? e.messageKey) as MessageKey));
      toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL'));
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="sm"
        title={t('invoices.pay_title')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button disabled={pay.isPending} onClick={() => pay.mutate()}>{t('invoices.pay_confirm')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="text-[13px] text-fg-muted">{t('invoices.detail_open')}: <Money amount={invoice.open_amount} currency={invoice.currency} /></div>
          <Field label={t('invoices.pay_date')}><DatePicker value={paidOn} onChange={setPaidOn} placeholder={t('filter.from')} /></Field>
          <Field label={t('invoices.pay_amount')} error={error}>
            <Input inputMode="decimal" className="text-right font-figures" value={amount} onChange={(e) => { setAmount(e.target.value); setError(undefined); }} />
          </Field>
          <label className="flex items-start justify-between gap-3 text-[13.5px]">
            <span>
              {t('invoices.pay_add_to_book')}
              <span className="block text-[12px] text-fg-faint">{t('invoices.pay_add_to_book_hint')}</span>
            </span>
            <Switch checked={addToBook} onCheckedChange={setAddToBook} />
          </label>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The compact "mark as paid" dialog (business 17.1.3): date and amount, default the whole open amount. */
export function PayDialog({ spId, invoice, onClose }: { spId: string; invoice: Pick<InvoiceRow, 'id' | 'version' | 'open_amount' | 'currency'> | null; onClose: () => void }) {
  return invoice ? <Body key={`${invoice.id}:${invoice.version}`} spId={spId} invoice={invoice} onClose={onClose} /> : null;
}
