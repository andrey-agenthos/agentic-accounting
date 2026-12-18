import { isInPdv, isSmallSp } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, DateTimeText, Money, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { BookOpen, Landmark, Pencil, StickyNote, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { deleteExpense, fetchExpense, fetchSp, useCategories } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { useCan } from '../statements/use-role';
import { krColumnLabel, shareToPercent } from './book-fields';
import { useCategoryView } from './categories';
import { EXPENSE_SOURCE_STATUSES } from './definition';
import { errorText } from '@/shared/error-text';

/**
 * Drawer of one expense (business 14.3): all fields, the links, and delete for a manual one (R-14.1). For an SP that
 * keeps business books it also shows the expense-book row (number, column, share, input PDV, supplier invoice, fixed
 * asset), and a manual expense is cancelled (storno) instead of deleted (business 26.6).
 */
export function ExpenseSheet({ spId, id, onClose, onEdit, onBack }: { spId: string; id: string | undefined; onClose: () => void; onEdit: (id: string) => void; onBack?: (() => void) | undefined }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const [confirm, setConfirm] = useState(false);
  const { data: categories } = useCategories(spId);
  const viewOf = useCategoryView(categories);
  const { data: e } = useQuery({ queryKey: ['sp', spId, 'expense', id], queryFn: () => fetchExpense(spId, id!), enabled: !!id });
  const { data: sp } = useQuery({ queryKey: ['firm', 'sp', spId], queryFn: () => fetchSp(spId), enabled: !!id });
  const books = !!sp && !isSmallSp(sp);
  const remove = useMutation({
    mutationFn: () => deleteExpense(spId, id!),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      setConfirm(false);
      if (r.storno) {
        toast(t('expenses.cancelled'));
        return;
      }
      qc.removeQueries({ queryKey: ['sp', spId, 'expense', id] });
      toast(t('expenses.deleted'));
      onClose();
    },
    onError: (err) => { setConfirm(false); toast.error(errorText(t, err)); },
  });
  const source = e ? EXPENSE_SOURCE_STATUSES[e.source] : undefined;
  const category = e ? viewOf(e.category_id) : undefined;
  const storno = e?.status === 'STORNO';
  const canRemove = !!e && e.source === 'MANUAL' && !storno && can('expenses:delete');
  const inBook = !!e && e.book_number !== null && !e.fixed_asset_id && e.class !== 'INCOME_TAX_PAYMENT' && e.category_id !== 'SYS_TAXES';
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {e ? (
          <SheetContent
            onBack={onBack} backLabel={onBack ? t('common.back') : undefined}
            title={e.title}
            description={e.supplier ?? undefined}
            actions={can('expenses:write') && !storno ? <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => onEdit(e.id)}><Pencil /></Button> : undefined}
            footer={canRemove ? (
              <Button variant="secondary" className="flex-1 text-danger" onClick={() => setConfirm(true)}>
                {books ? <Undo2 /> : <Trash2 />}{t(books ? 'expenses.storno' : 'expenses.delete')}
              </Button>
            ) : undefined}
          >
            <DetailSection>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className={storno ? 'text-[28px] font-semibold leading-none tracking-tight text-fg-muted line-through' : 'text-[28px] font-semibold leading-none tracking-tight'}>
                    <Money amount={e.amount} currency={e.currency} />
                  </div>
                  {e.rate_missing ? (
                    <div className="mt-1.5"><StatusBadge tone="warning">{t('expenses.no_rate')}</StatusBadge></div>
                  ) : e.currency !== 'BAM' && e.amount_bam ? (
                    <div className="mt-1.5 text-[12.5px] text-fg-muted">≈ <Money amount={e.amount_bam} currency="BAM" /></div>
                  ) : null}
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  {storno ? <StatusBadge tone="danger">{t('expense_status.STORNO')}</StatusBadge> : null}
                  {source ? <StatusBadge tone={source.tone}>{t(source.label)}</StatusBadge> : null}
                  {category ? <StatusBadge tone={category.tone}>{category.name}</StatusBadge> : null}
                </div>
              </div>
            </DetailSection>
            <DetailSection>
              <dl>
                <DetailRow label={t('expenses.col.date')}><DateText value={e.date} /></DetailRow>
                <DetailRow label={t('expenses.col.category')}>{category?.name}</DetailRow>
                {e.supplier ? <DetailRow label={t('expenses.col.supplier')}>{e.supplier}</DetailRow> : null}
                <DetailRow label={t('expenses.detail_class')}>{t(`expense_class.${e.class}`)}</DetailRow>
                {e.statement_line_id ? <DetailRow label={t('expenses.detail_statement')}>{t('expenses.detail_statement_linked')}</DetailRow> : null}
                {e.supplier_document_id ? <DetailRow label={t('expenses.detail_document')}>{t('expenses.detail_document_linked')}</DetailRow> : null}
                {e.obligation_ids.length > 0 ? <DetailRow label={t('expenses.detail_obligations')}>{e.obligation_ids.length}</DetailRow> : null}
                <DetailRow label={t('expenses.detail_created')}><DateTimeText value={e.created_at} /></DetailRow>
                {e.storno_at ? <DetailRow label={t('expenses.detail_storno')}><DateTimeText value={e.storno_at} /></DetailRow> : null}
              </dl>
            </DetailSection>
            {books ? (
              <DetailSection icon={BookOpen} title={t('expense_book.section')}>
                <dl>
                  <DetailRow label={t('expense_book.number')}>
                    {e.book_number !== null && e.book_year !== null ? t('expense_book.number_value', { number: e.book_number, year: e.book_year }) : '—'}
                  </DetailRow>
                  {e.fixed_asset_id ? (
                    <DetailRow label={t('expense_book.asset')}>
                      <Link to="/sp/$spId/assets-book" params={{ spId }} search={{ tab: 'assets', item: e.fixed_asset_id }} className="font-medium text-accent">{t('expense_book.asset_open')}</Link>
                    </DetailRow>
                  ) : inBook ? (
                    <>
                      <DetailRow label={t('expense_book.column')}>{t(krColumnLabel(e.effective_book_column))}</DetailRow>
                      <DetailRow label={t('expense_book.share')}>{shareToPercent(e.effective_deductible_share)} %</DetailRow>
                      {sp && isInPdv(sp) ? <DetailRow label={t('expense_book.vat')}><Money amount={e.vat_amount} currency="BAM" /></DetailRow> : null}
                    </>
                  ) : (
                    <DetailRow label={t('expense_book.column')}>{t('expense_book.not_in_book')}</DetailRow>
                  )}
                  <DetailRow label={t('expense_book.supplier_invoice')}>{e.supplier_invoice_label ?? t('expense_book.supplier_invoice_none')}</DetailRow>
                </dl>
                {e.fixed_asset_id ? (
                  <p className="mt-2 text-[12.5px] text-fg-muted">{t('expense_book.asset_linked')}</p>
                ) : !storno && e.class === 'EXPENSE' && can('expenses:write') ? (
                  <div className="mt-3">
                    <Button asChild variant="secondary" size="sm">
                      <Link to="/sp/$spId/assets-book" params={{ spId }} search={{ tab: 'assets', new: true, from_expense: e.id }}><Landmark />{t('expense_book.make_asset')}</Link>
                    </Button>
                  </div>
                ) : null}
              </DetailSection>
            ) : null}
            {e.notes ? <DetailSection icon={StickyNote} title={t('expense_form.notes')}><p className="whitespace-pre-wrap text-[13.5px]">{e.notes}</p></DetailSection> : null}
          </SheetContent>
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t(books ? 'expenses.storno_title' : 'expenses.delete_title')}
        description={t(books ? 'expenses.storno_body' : 'expenses.delete_body')}
        confirmLabel={t(books ? 'expenses.storno' : 'expenses.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
