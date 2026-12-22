import { ApiError } from '@sp/api-client';
import { KpoOpeningInputSchema, type KpoOpeningInput, type KpoOpeningItem } from '@sp/contracts';
import { formatDate } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DatePicker, Dialog, DialogContent, Field, Input, Money, Select, toast } from '@sp/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { createKpoOpening, deleteKpoOpening, fetchKpoOpening, updateKpoOpening } from '@/api';
import { errorText } from '@/shared/error-text';
import { useCan } from '../statements/use-role';

const EMPTY: KpoOpeningInput = { part: 'RECEIVABLE', party: '', document_number: '', document_date: '', amount: '', settled_on: '' };
const inputOf = (i: KpoOpeningItem, settled: string): KpoOpeningInput => ({
  part: i.part, party: i.party, document_number: i.document_number, document_date: i.document_date, amount: i.amount, settled_on: settled,
});

/**
 * The onboarding opening state of Knjiga potraživanja i obaveza (business 26.7): receivables and payables that were
 * open when the book started in the app. They count in "Doneseno stanje"; a settled date adds the row that closes one.
 */
export function KpoOpeningDialog({ spId, open, part, onClose }: { spId: string; open: boolean; part: KpoOpeningItem['part']; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const { data } = useQuery({ queryKey: ['sp', spId, 'kpo-opening'], queryFn: () => fetchKpoOpening(spId), enabled: open });
  const { control, register, handleSubmit, reset, setError, formState: { errors } } = useForm<KpoOpeningInput>({
    resolver: zodResolver(KpoOpeningInputSchema), values: { ...EMPTY, part },
  });
  const changed = () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); };
  const onError = (e: unknown) => {
    if (e instanceof ApiError && e.fieldErrors) {
      for (const [k, v] of Object.entries(e.fieldErrors)) setError(k as keyof KpoOpeningInput, { message: v as string });
      return;
    }
    toast.error(errorText(t, e));
  };
  const create = useMutation({
    mutationFn: (v: KpoOpeningInput) => createKpoOpening(spId, v),
    // The form stays open: without `keepFieldsRef` the inputs are forgotten and the next item typed is not seen (FE-60).
    onSuccess: () => { changed(); reset({ ...EMPTY, part }, { keepFieldsRef: true }); toast.success(t('kpo.opening_saved')); },
    onError,
  });
  const settle = useMutation({
    mutationFn: ({ item, settled }: { item: KpoOpeningItem; settled: string }) => updateKpoOpening(spId, item, inputOf(item, settled)),
    onSuccess: () => { changed(); toast.success(t('kpo.opening_saved')); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteKpoOpening(spId, id),
    onSuccess: () => { changed(); toast(t('kpo.opening_deleted')); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  if (!open) return null;
  const err = (k: keyof KpoOpeningInput) => (errors[k]?.message ? t(errors[k]!.message as MessageKey) : undefined);
  const items = (data?.items ?? []).filter((i) => i.part === part);
  const parts = [{ value: 'RECEIVABLE', label: t('kpo.tab_receivables') }, { value: 'PAYABLE', label: t('kpo.tab_payables') }];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('kpo.opening_title')} description={t('kpo.opening_hint')} footer={<Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>}>
        <div className="flex flex-col gap-5">
          {items.length === 0 ? (
            <p className="text-[13.5px] text-fg-muted">{t('kpo.opening_empty')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
              {items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-medium">{i.party}</div>
                    <div className="text-[12.5px] text-fg-muted">
                      {`${i.document_number} · ${formatDate(i.document_date)} · `}
                      {i.settled_on ? t('kpo.opening_settled_on', { date: formatDate(i.settled_on) }) : t('kpo.opening_open')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-figures text-[13.5px]"><Money amount={i.amount} /></span>
                    {can('expenses:write') ? (
                      <div className="w-36">
                        <DatePicker value={i.settled_on ?? ''} onChange={(v) => settle.mutate({ item: i, settled: v ?? '' })} placeholder={t('kpo.opening_settled')} />
                      </div>
                    ) : null}
                    {can('expenses:delete') ? (
                      <Button variant="ghost" size="icon-sm" aria-label={t('kpo.opening_delete')} disabled={remove.isPending} onClick={() => remove.mutate(i.id)}><Trash2 /></Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {can('expenses:write') ? (
            <form className="flex flex-col gap-3 border-t border-line pt-4" onSubmit={handleSubmit((v) => create.mutate(v))}>
              <div className="text-[12px] font-medium uppercase tracking-wide text-fg-muted">{t('kpo.opening_new')}</div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('kpo.opening_part')}>
                  <Controller control={control} name="part" render={({ field }) => <Select value={field.value} onValueChange={field.onChange} options={parts} />} />
                </Field>
                <Field label={t('kpo.opening_party')} error={err('party')}><Input {...register('party')} /></Field>
                <Field label={t('kpo.opening_document')} error={err('document_number')}><Input {...register('document_number')} /></Field>
                <Field label={t('kpo.opening_date')} error={err('document_date')}>
                  <Controller control={control} name="document_date" render={({ field }) => <DatePicker value={field.value} onChange={(v) => field.onChange(v ?? '')} placeholder={t('kpo.opening_date')} />} />
                </Field>
                <Field label={t('kpo.opening_amount')} error={err('amount')}><Input inputMode="decimal" className="text-right font-figures" placeholder="0,00" {...register('amount')} /></Field>
                <Field label={t('kpo.opening_settled')} hint={t('kpo.opening_settled_hint')} error={err('settled_on')}>
                  <Controller control={control} name="settled_on" render={({ field }) => <DatePicker value={field.value ?? ''} onChange={(v) => field.onChange(v ?? '')} placeholder={t('kpo.opening_settled')} />} />
                </Field>
              </div>
              <div><Button type="submit" disabled={create.isPending}>{t('kpo.opening_save')}</Button></div>
            </form>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
