import { ApiError } from '@sp/api-client';
import { formatMoney, parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DatePicker, Dialog, DialogContent, Field, Input, Money, toast } from '@sp/ui';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { fetchFeeLedger, recordFeePayment } from '@/api';
import { todayIso } from '@/shared/dates';
import { errorText } from '@/shared/error-text';
import { useMonthLabel } from '@/shared/month-select';
import { FEES_KEY } from './definition';

/** Waits until the value has been still for `ms`, so the split preview is not asked for on every key. */
function useSettled<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/**
 * "Evidentiraj uplatu" (business 29.8.1): one amount the entrepreneur paid, spread over the open charges oldest first.
 * The split is shown before saving; the amount may not exceed what is owed (Q-FC-04).
 */
export function RecordPaymentDialog({ spId, onClose, onDone }: { spId: string; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const label = useMonthLabel();
  const ledger = useQuery({ queryKey: [...FEES_KEY, 'ledger', spId], queryFn: () => fetchFeeLedger(spId) });
  const owed = ledger.data?.totals.owed;
  const [amount, setAmount] = useState<string | null>(null);
  const [paidOn, setPaidOn] = useState(todayIso());
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const text = amount ?? (owed ? owed.replace('.', ',') : '');
  const parsed = parseMoneyInput(text);
  const settled = useSettled(parsed);
  const preview = useQuery({
    queryKey: [...FEES_KEY, 'ledger', spId, 'preview', settled],
    queryFn: () => recordFeePayment(spId, { amount: settled!, paid_on: todayIso(), preview: true }),
    enabled: !!settled && Number(settled) > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const save = useMutation({
    mutationFn: () => {
      if (!parsed || Number(parsed) <= 0) throw new ApiError(400, 'VALIDATION_FAILED', 'fees.err_amount', undefined, { amount: 'fees.err_amount' }, undefined);
      return recordFeePayment(spId, { amount: parsed, paid_on: paidOn, ...(note.trim() ? { note: note.trim() } : {}) });
    },
    onSuccess: () => { onDone(); toast.success(t('fees.pay_done')); onClose(); },
    onError: (e) => (e instanceof ApiError && e.fieldErrors ? setErrors(e.fieldErrors) : toast.error(errorText(t, e))),
  });
  const err = (k: string) => (errors[k] ? t(errors[k] as MessageKey) : undefined);
  const previewErr = preview.error instanceof ApiError && preview.error.fieldErrors?.['amount'];
  const split = preview.data && !previewErr ? preview.data : null;
  // Mounts with the ledger sheet's data (same query), so on a direct link it opens above the sheet, not under it.
  if (!ledger.data) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('fees.pay_title')}
        description={`${ledger.data.sp_name} · ${t('fees.pay_owed', { amount: formatMoney(ledger.data.totals.owed) })}`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button disabled={save.isPending || !parsed} onClick={() => save.mutate()}>{t('fees.pay_confirm')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('fees.pay_amount')} error={err('amount') ?? (previewErr ? t(previewErr as MessageKey) : undefined)}>
              <Input inputMode="decimal" className="text-right font-figures" value={text} onChange={(e) => { setAmount(e.target.value); setErrors({}); }} autoFocus />
            </Field>
            <Field label={t('fees.pay_date')} error={err('paid_on')}>
              <DatePicker value={paidOn} onChange={(v) => { setPaidOn(v); setErrors({}); }} placeholder={t('fees.pay_date')} />
            </Field>
          </div>
          <Field label={t('fees.pay_note')}>
            <Input value={note} maxLength={300} placeholder={t('fees.pay_note_placeholder')} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {split ? (
            <section className="rounded-lg border border-line" aria-label={t('fees.pay_split')}>
              <header className="border-b border-line bg-subtle px-4 py-2 text-[11.5px] font-semibold uppercase tracking-wide text-fg-faint">{t('fees.pay_split')}</header>
              <ul className="divide-y divide-line px-4">
                {split.allocation.map((a) => (
                  <li key={a.obligation_id} className="flex items-baseline gap-2 py-2 text-[13px]">
                    <span className="capitalize">{label(a.period)}</span>
                    <span className="text-[12px] text-fg-faint">{t(a.settles ? 'fees.pay_settles' : 'fees.pay_partly')}</span>
                    <span className="ml-auto"><Money amount={a.amount} /></span>
                  </li>
                ))}
              </ul>
              <footer className="flex justify-between border-t border-line px-4 py-2 text-[12.5px] text-fg-muted">
                <span className="font-figures">{t('fees.pay_owed', { amount: formatMoney(split.owed_before) })}</span>
                <span className="font-figures">{t('fees.pay_owed_after', { amount: formatMoney(split.owed_after) })}</span>
              </footer>
            </section>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
