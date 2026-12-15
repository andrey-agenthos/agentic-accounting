import { ApiError } from '@sp/api-client';
import { BCP47, type MessageKey } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import { Button, Dialog, DialogContent, Field, Input, Money, Select, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { deleteTaxAdvance, fetchTaxAdvances, setTaxAdvance } from '@/api';
import { todayIso } from '@/shared/dates';
import { errorText } from '@/shared/error-text';
import { useCan } from '../statements/use-role';

/** "2026-07" → "jul 2026". */
export function monthLabel(period: string, locale: keyof typeof BCP47): string {
  return new Date(`${period}-01T00:00:00Z`).toLocaleString(BCP47[locale], { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * The akontacija schedule of a bigger SP (business 26.4, Q-BK-02): the monthly income-tax advance the accountant sets
 * from a month on. Saving recalculates the income-tax obligations from that month.
 */
export function AdvancesDialog({ spId, open, onClose }: { spId: string; open: boolean; onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const can = useCan();
  const { data } = useQuery({ queryKey: ['sp', spId, 'tax-advances'], queryFn: () => fetchTaxAdvances(spId), enabled: open });
  const today = todayIso();
  const [year, setYear] = useState(today.slice(0, 4));
  const [month, setMonth] = useState(today.slice(5, 7));
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<MessageKey | undefined>();
  const done = () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); };
  const save = useMutation({
    mutationFn: () => setTaxAdvance(spId, { valid_from_month: `${year}-${month}`, amount, ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: () => { done(); setAmount(''); setNote(''); setError(undefined); toast.success(t('tax_advance.saved')); },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors?.['amount']) { setError(e.fieldErrors['amount'] as MessageKey); return; }
      toast.error(errorText(t, e));
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteTaxAdvance(spId, id),
    onSuccess: () => { done(); toast(t('tax_advance.deleted')); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  if (!open) return null;
  const thisYear = Number(today.slice(0, 4));
  const years = [thisYear - 1, thisYear, thisYear + 1].map((y) => ({ value: String(y), label: String(y) }));
  const months = Array.from({ length: 12 }, (_, k) => {
    const m = String(k + 1).padStart(2, '0');
    return { value: m, label: new Date(Date.UTC(2000, k, 1)).toLocaleString(BCP47[locale], { month: 'long', timeZone: 'UTC' }) };
  });
  const items = data?.items ?? [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('tax_advance.title')}
        description={t('tax_advance.hint')}
        footer={<Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>}
      >
        <div className="flex flex-col gap-5">
          {items.length === 0 ? (
            <p className="text-[13.5px] text-fg-muted">{t('tax_advance.empty')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
              {[...items].reverse().map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium capitalize">{t('tax_advance.from', { month: monthLabel(a.valid_from_month, locale) })}</div>
                    {a.note ? <div className="truncate text-[12.5px] text-fg-muted">{a.note}</div> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-figures text-[13.5px]"><Money amount={a.amount} /></span>
                    {can('taxes:write') ? (
                      <Button variant="ghost" size="icon-sm" aria-label={t('tax_advance.delete')} disabled={remove.isPending} onClick={() => remove.mutate(a.id)}><Trash2 /></Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {can('taxes:write') ? (
            <div className="flex flex-col gap-3 border-t border-line pt-4">
              <div className="text-[12px] font-medium uppercase tracking-wide text-fg-muted">{t('tax_advance.new')}</div>
              <div className="grid grid-cols-[1fr_6rem_8rem] gap-3">
                <Field label={t('tax_advance.month')}><Select value={month} onValueChange={setMonth} options={months} /></Field>
                <Field label={t('tax_advance.year')}><Select value={year} onValueChange={setYear} options={years} /></Field>
                <Field label={t('tax_advance.amount')} error={error ? t(error) : undefined}>
                  <Input inputMode="decimal" className="text-right font-figures" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value)} />
                </Field>
              </div>
              <Field label={t('tax_advance.note')} hint={t('tax_advance.note_hint')}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <div><Button disabled={!amount.trim() || save.isPending} onClick={() => save.mutate()}>{t('tax_advance.save')}</Button></div>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
