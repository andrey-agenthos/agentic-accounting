import { ApiError } from '@sp/api-client';
import { INCOME_BOOK_COLUMNS, isHandEditable, type IncomeBookColumn, type IncomeEntryDetail } from '@sp/contracts';
import { parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DateText, DatePicker, Dialog, DialogContent, Field, Input, Select, Skeleton, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { createIncomeEntry, fetchIncomeEntry, updateIncomeEntry } from '@/api';
import { todayIso } from '@/shared/dates';

const FORM_ID = 'income-entry-form';

type Values = { posted_at: string; description: string; column: IncomeBookColumn; amount: string };

const columnOf = (e: IncomeEntryDetail): IncomeBookColumn => INCOME_BOOK_COLUMNS.find((c) => Number(e[c]) > 0) ?? 'services';

function Body({ spId, entry, year, onClose }: { spId: string; entry: IncomeEntryDetail | undefined; year: number; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const today = todayIso();
  const hand = !entry || isHandEditable(entry.source);
  const { control, register, handleSubmit, setError, formState: { errors } } = useForm<Values>({
    defaultValues: entry
      ? { posted_at: entry.posted_at, description: entry.description, column: columnOf(entry), amount: entry.total.replace('.', ',') }
      : { posted_at: today.startsWith(String(year)) ? today : `${year}-12-31`, description: '', column: 'services', amount: '' },
  });
  const save = useMutation({
    mutationFn: (v: Values) => {
      const amount = parseMoneyInput(v.amount);
      if (!amount) throw new ApiError(400, 'VALIDATION_FAILED', 'invoice_form.err_price', undefined, { amount: 'invoice_form.err_price' }, undefined);
      return entry
        ? updateIncomeEntry(spId, entry.id, entry.version, { description: v.description, column: v.column, ...(hand ? { posted_at: v.posted_at, amount } : {}) })
        : createIncomeEntry(spId, { posted_at: v.posted_at, description: v.description, column: v.column, amount });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t('income_book.saved')); onClose(); },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError(path as keyof Values, { message: key });
        return;
      }
      toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL'));
    },
  });
  const err = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="sm"
        title={t(entry ? 'income_form.title_edit' : 'income_form.title_new')}
        description={entry && !hand ? t('income_form.locked_hint') : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form={FORM_ID} disabled={save.isPending}>{t('common.save')}</Button>
          </>
        }
      >
        <form noValidate id={FORM_ID} className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)}>
          <Field label={t('income_form.date')} error={err(errors.posted_at?.message)}>
            {hand ? (
              <Controller control={control} name="posted_at" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('filter.from')} />} />
            ) : (
              <DateText value={entry.posted_at} />
            )}
          </Field>
          <Field label={t('income_form.description')} error={err(errors.description?.message)}>
            <Input autoFocus {...register('description', { required: 'income_form.err_description' })} />
          </Field>
          <Field label={t('income_form.column')}>
            <Controller
              control={control}
              name="column"
              render={({ field }) => <Select value={field.value} onValueChange={field.onChange} options={INCOME_BOOK_COLUMNS.map((c) => ({ value: c, label: t(`income_book.col.${c}`) }))} />}
            />
          </Field>
          <Field label={t('income_form.amount')} error={err(errors.amount?.message)}>
            <Input inputMode="decimal" className="text-right font-figures" disabled={!hand} {...register('amount', { required: 'invoice_form.err_price' })} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** New (`id` undefined) or edit entry dialog (business 13.3.3, 13.4): a statement or invoice entry locks date and amount. */
export function EntryDialog({ spId, open, id, year, onClose }: { spId: string; open: boolean; id: string | undefined; year: number; onClose: () => void }) {
  const { data: entry, isLoading } = useQuery({ queryKey: ['sp', spId, 'income-entry', id], queryFn: () => fetchIncomeEntry(spId, id!), enabled: open && !!id });
  if (!open) return null;
  if (id && isLoading) return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent width="sm" title=" " ><Skeleton className="h-40" /></DialogContent></Dialog>;
  return <Body key={entry ? `${entry.id}:${entry.version}` : 'new'} spId={spId} entry={entry} year={year} onClose={onClose} />;
}
