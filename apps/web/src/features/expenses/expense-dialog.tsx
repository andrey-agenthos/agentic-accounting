import { ApiError } from '@sp/api-client';
import { isInPdv, isSmallSp, type Currency, type ExpenseDetail, type KrColumn, type SupplierInvoiceRow } from '@sp/contracts';
import { formatMoney, parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import { Button, Combobox, DateText, DatePicker, Dialog, DialogContent, Field, Input, Select, Skeleton, Textarea, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { createExpense, fetchExpense, fetchLinkCandidates, fetchSp, listSupplierInvoices, updateExpense, useCategories } from '@/api';
import { PICKABLE_COLUMNS, krColumnLabel, percentToShare, shareToPercent } from './book-fields';
import { todayIso } from '@/shared/dates';
import { pickerCategories, useCategoryView } from './categories';
import { errorText } from '@/shared/error-text';

const FORM_ID = 'expense-form';
const NO_LINK = 'none';
const CURRENCIES = [{ value: 'BAM', label: 'KM' }, { value: 'EUR', label: 'EUR' }, { value: 'USD', label: 'USD' }];

export type Values = {
  title: string; date: string; amount: string; currency: Currency; category_id: string; supplier: string; notes: string; link: string;
  /** Expense-book fields of an SP that keeps business books (business 26.6). */
  book_column: string; share: string; vat: string; supplier_invoice: string;
};
const FROM_CATEGORY = 'category';
const NO_INVOICE = 'none';

/** Server field → form field. */
const FIELD_OF: Record<string, string> = { vat_amount: 'vat', deductible_share: 'share' };

/** Supplier invoices of the same supplier and amount first (business 26.7 "Poveži s ulaznom fakturom"). */
function rankInvoices(items: SupplierInvoiceRow[], e: ExpenseDetail): SupplierInvoiceRow[] {
  const key = (v: string | null) => (v ?? '').trim().toLowerCase();
  const score = (i: SupplierInvoiceRow) => (key(i.supplier_name) === key(e.supplier) ? 2 : 0) + (i.total === (e.amount_bam ?? e.amount) ? 1 : 0);
  return [...items].sort((a, b) => score(b) - score(a));
}

function Body({ spId, expense, onClose, prefill }: { spId: string; expense: ExpenseDetail | undefined; onClose: () => void; prefill: Partial<Values> | undefined }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { data: categories } = useCategories(spId);
  const viewOf = useCategoryView(categories);
  const hand = !expense || expense.source === 'MANUAL';
  const { data: sp } = useQuery({ queryKey: ['firm', 'sp', spId], queryFn: () => fetchSp(spId) });
  // The book fields exist for an SP that keeps business books; only an existing expense has a book number (26.6).
  const books = !!expense && !!sp && !isSmallSp(sp);
  const pdv = !!sp && isInPdv(sp);
  const { data: supplierInvoices } = useQuery({
    queryKey: ['sp', spId, 'supplier-invoices', 'picker'],
    queryFn: () => listSupplierInvoices(spId, { first: 200, sort: [{ field: 'received_date', direction: 'desc' }] }),
    enabled: books,
  });
  const book = {
    book_column: expense?.book_column ?? FROM_CATEGORY, share: shareToPercent(expense?.deductible_share), vat: expense && Number(expense.vat_amount) > 0 ? expense.vat_amount.replace('.', ',') : '',
    supplier_invoice: expense?.supplier_invoice_id ?? NO_INVOICE,
  };
  const { control, register, handleSubmit, setError, formState: { errors } } = useForm<Values>({
    defaultValues: expense
      ? { title: expense.title, date: expense.date, amount: expense.amount.replace('.', ','), currency: expense.currency, category_id: expense.category_id ?? '', supplier: expense.supplier ?? '', notes: expense.notes ?? '', link: NO_LINK, ...book }
      : { title: '', date: todayIso(), amount: '', currency: 'BAM', category_id: '', supplier: '', notes: '', link: NO_LINK, ...book, ...prefill },
  });
  const [date, amountText, currency, link] = useWatch({ control, name: ['date', 'amount', 'currency', 'link'] });
  const amount = parseMoneyInput(amountText);
  // A cash expense may really be a payment already on a statement: offer to link instead of making a second record (business 14.3).
  const { data: candidates = [] } = useQuery({
    queryKey: ['sp', spId, 'link-candidates', date, amount, currency],
    queryFn: () => fetchLinkCandidates(spId, date, amount!, currency),
    enabled: !expense && !!amount && Number(amount) > 0,
  });
  const save = useMutation({
    mutationFn: (v: Values) => {
      const money = parseMoneyInput(v.amount);
      if (!money) throw new ApiError(400, 'VALIDATION_FAILED', 'invoice_form.err_price', undefined, { amount: 'invoice_form.err_price' }, undefined);
      const category = v.category_id || null;
      if (expense) {
        const share = percentToShare(v.share);
        if (books && share === undefined) throw new ApiError(400, 'VALIDATION_FAILED', 'expense_form.err_share', undefined, { share: 'expense_form.err_share' }, undefined);
        const vat = v.vat.trim() === '' ? '0.00' : parseMoneyInput(v.vat);
        if (books && pdv && !vat) throw new ApiError(400, 'VALIDATION_FAILED', 'expense_form.err_vat', undefined, { vat: 'expense_form.err_vat' }, undefined);
        return updateExpense(spId, expense.id, expense.version, {
          title: v.title, category_id: category, supplier: v.supplier || null, notes: v.notes || null, ...(hand ? { date: v.date, amount: money, currency: v.currency } : {}),
          ...(books ? {
            book_column: v.book_column === FROM_CATEGORY ? null : (v.book_column as KrColumn),
            deductible_share: share ?? null,
            supplier_invoice_id: v.supplier_invoice === NO_INVOICE ? null : v.supplier_invoice,
            ...(pdv ? { vat_amount: vat! } : {}),
          } : {}),
        });
      }
      return createExpense(spId, {
        title: v.title, date: v.date, amount: money, currency: v.currency, category_id: category, supplier: v.supplier || undefined, notes: v.notes || undefined,
        ...(v.link !== NO_LINK ? { statement_line_id: v.link } : {}),
      });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); void qc.invalidateQueries({ queryKey: ['firm'] }); toast.success(t('expenses.saved')); onClose(); },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError((FIELD_OF[path] ?? path) as keyof Values, { message: key });
        return;
      }
      toast.error(errorText(t, e));
    },
  });
  const err = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);
  const options = pickerCategories(categories).map((c) => ({ value: c.id, label: viewOf(c.id).name, hint: c.description }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t(expense ? 'expense_form.title_edit' : 'expense_form.title_new')}
        description={expense && !hand ? t('expense_form.locked_hint') : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form={FORM_ID} disabled={save.isPending}>{t('common.save')}</Button>
          </>
        }
      >
        <form noValidate id={FORM_ID} className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)}>
          <Field label={t('expense_form.title')} error={err(errors.title?.message)}>
            <Input autoFocus {...register('title', { required: 'expense_form.err_title' })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('expense_form.date')}>
              {hand ? (
                <Controller control={control} name="date" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('filter.from')} />} />
              ) : (
                <DateText value={expense.date} />
              )}
            </Field>
            <Field label={t('expense_form.amount')} error={err(errors.amount?.message)}>
              <div className="flex gap-2">
                <Input inputMode="decimal" className="min-w-0 text-right font-figures" disabled={!hand} {...register('amount', { required: 'invoice_form.err_price' })} />
                <Controller control={control} name="currency" render={({ field }) => (hand ? <Select className="w-24" value={field.value} onValueChange={field.onChange} options={CURRENCIES} /> : <span className="self-center text-[13px] text-fg-muted">{field.value}</span>)} />
              </div>
            </Field>
          </div>
          <Field label={t('expense_form.category')} error={err(errors.category_id?.message)} hint={t('expense_form.category_hint')}>
            <Controller
              control={control}
              name="category_id"
              render={({ field }) => (
                <Combobox options={options} value={field.value || undefined} onChange={field.onChange} placeholder={t('expenses.uncategorized')} searchPlaceholder={t('expense_form.category_search')} emptyText={t('list.no_results')} />
              )}
            />
          </Field>
          <Field label={t('expense_form.supplier')}><Input {...register('supplier')} /></Field>
          <Field label={t('expense_form.notes')}><Textarea rows={2} {...register('notes')} /></Field>
          {books && expense ? (
            <fieldset className="flex flex-col gap-4 border-t border-line pt-4">
              <legend className="sr-only">{t('expense_book.section')}</legend>
              <div className="text-[12px] font-medium uppercase tracking-wide text-fg-muted">{t('expense_book.section')}</div>
              <div className="grid grid-cols-[1fr_7rem] gap-3">
                <Field label={t('expense_book.column')}>
                  <Controller
                    control={control}
                    name="book_column"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                        options={[
                          { value: FROM_CATEGORY, label: t('expense_book.column_default', { column: t(krColumnLabel(expense.effective_book_column)) }) },
                          ...PICKABLE_COLUMNS.map((c) => ({ value: c, label: t(krColumnLabel(c)) })),
                        ]}
                      />
                    )}
                  />
                </Field>
                <Field label={t('expense_book.share')} error={err(errors.share?.message)}>
                  <Input inputMode="decimal" className="text-right font-figures" placeholder={shareToPercent(expense.effective_deductible_share)} {...register('share')} />
                </Field>
              </div>
              {pdv ? (
                <Field label={t('expense_book.vat')} hint={t('expense_book.vat_hint')} error={err(errors.vat?.message)}>
                  <Input inputMode="decimal" className="text-right font-figures" placeholder="0,00" {...register('vat')} />
                </Field>
              ) : null}
              <Field label={t('expense_book.supplier_invoice')} hint={t('expense_book.supplier_invoice_hint')}>
                <Controller
                  control={control}
                  name="supplier_invoice"
                  render={({ field }) => (
                    <Combobox
                      value={field.value === NO_INVOICE ? undefined : field.value}
                      onChange={(v) => field.onChange(v ?? NO_INVOICE)}
                      placeholder={t('expense_book.supplier_invoice_none')}
                      searchPlaceholder={t('expense_book.supplier_invoice_search')}
                      emptyText={t('list.no_results')}
                      options={rankInvoices(supplierInvoices?.items ?? [], expense).map((i) => ({
                        value: i.id, label: `${i.supplier_name} · ${i.number}`, hint: `${formatMoney(i.total, 'BAM')} · ${i.invoice_date}`,
                      }))}
                    />
                  )}
                />
              </Field>
            </fieldset>
          ) : null}
          {candidates.length > 0 ? (
            <Field label={t('expense_form.link_title')} hint={t('expense_form.link_hint', { count: candidates.length })}>
              <Controller
                control={control}
                name="link"
                render={({ field }) => (
                  <Select
                    value={link}
                    onValueChange={field.onChange}
                    options={[{ value: NO_LINK, label: t('expense_form.link_none') }, ...candidates.map((c) => ({ value: c.line_id, label: `${c.posted_at} · ${c.counterparty || c.description}` }))]}
                  />
                )}
              />
            </Field>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** New (cash) or edit expense dialog; a statement expense locks date, amount and currency (business 14.1). */
export function ExpenseDialog({ spId, open, id, onClose, prefill }: { spId: string; open: boolean; id: string | undefined; onClose: () => void; /** Starting values of a new expense (an expense made from a bank line; `link` is the line's id). */ prefill?: Partial<Values> | undefined }) {
  const { data: expense, isLoading } = useQuery({ queryKey: ['sp', spId, 'expense', id], queryFn: () => fetchExpense(spId, id!), enabled: open && !!id });
  if (!open) return null;
  if (id && isLoading) return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent title=" "><Skeleton className="h-48" /></DialogContent></Dialog>;
  return <Body key={expense ? `${expense.id}:${expense.version}` : 'new'} spId={spId} expense={expense} onClose={onClose} prefill={prefill} />;
}
