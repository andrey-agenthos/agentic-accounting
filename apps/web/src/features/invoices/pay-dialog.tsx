import { ApiError } from '@sp/api-client';
import type { InvoicePayment, InvoiceRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DatePicker, Dialog, DialogContent, Field, Input, Money, Switch, toast } from '@sp/ui';
import { addMoney, parseMoneyInput } from '@sp/domain';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { recordInvoicePayment, updateInvoicePayment } from '@/api';
import { todayIso } from '@/shared/dates';
import { errorText } from '@/shared/error-text';

type Invoice = Pick<InvoiceRow, 'id' | 'version' | 'open_amount' | 'currency'>;

function Body({ spId, invoice, payment, onClose }: { spId: string; invoice: Invoice; payment?: InvoicePayment | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  // Editing a payment: what was open before it is what it may cover.
  const open = payment ? addMoney(invoice.open_amount, payment.amount) : invoice.open_amount;
  const [paidOn, setPaidOn] = useState(payment?.paid_on ?? todayIso());
  const [amount, setAmount] = useState((payment?.amount ?? invoice.open_amount).replace('.', ','));
  const [error, setError] = useState<string>();
  const [addToBook, setAddToBook] = useState(true);
  const pay = useMutation({
    mutationFn: () => {
      const parsed = parseMoneyInput(amount);
      if (!parsed) throw new ApiError(400, 'VALIDATION_FAILED', 'invoice_form.err_price', undefined, undefined, undefined);
      return payment ? updateInvoicePayment(spId, invoice, payment.id, paidOn, parsed) : recordInvoicePayment(spId, invoice, paidOn, parsed, addToBook);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      toast.success(t(payment ? 'invoices.payment_updated' : 'invoices.paid_recorded'));
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED') return setError(t((e.fieldErrors?.['amount'] ?? e.messageKey) as MessageKey));
      toast.error(errorText(t, e));
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="sm"
        title={t(payment ? 'invoices.payment_edit_title' : 'invoices.pay_title')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button disabled={pay.isPending} onClick={() => pay.mutate()}>{t(payment ? 'common.save' : 'invoices.pay_confirm')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="text-[13px] text-fg-muted">{t('invoices.detail_open')}: <Money amount={open} currency={invoice.currency} /></div>
          <Field label={t('invoices.pay_date')}><DatePicker value={paidOn} onChange={setPaidOn} placeholder={t('filter.from')} /></Field>
          <Field label={t('invoices.pay_amount')} error={error}>
            <Input inputMode="decimal" className="text-right font-figures" value={amount} onChange={(e) => { setAmount(e.target.value); setError(undefined); }} />
          </Field>
          {payment ? null : <label className="flex items-start justify-between gap-3 text-[13.5px]">
            <span>
              {t('invoices.pay_add_to_book')}
              <span className="block text-[12px] text-fg-faint">{t('invoices.pay_add_to_book_hint')}</span>
            </span>
            <Switch checked={addToBook} onCheckedChange={setAddToBook} />
          </label>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The compact "mark as paid" dialog (business 17.1.3): date and amount, default the whole open amount. With `payment` it
 * corrects that manual payment instead (17.1.2); its income book entry follows.
 */
export function PayDialog({ spId, invoice, payment, onClose }: { spId: string; invoice: Invoice | null; payment?: InvoicePayment | undefined; onClose: () => void }) {
  return invoice ? <Body key={`${invoice.id}:${invoice.version}:${payment?.id ?? ''}`} spId={spId} invoice={invoice} payment={payment} onClose={onClose} /> : null;
}
