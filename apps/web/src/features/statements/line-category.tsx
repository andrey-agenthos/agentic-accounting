import type { TransactionDetail, TransactionRow } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Combobox, Field, toast, type GridColumn } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { decideTransaction, useCategories } from '@/api';
import { UNDO_TOAST_MS } from '@/shared/config';
import { errorText } from '@/shared/error-text';
import { pickerCategories, useCategoryView } from '../expenses/categories';
import { CategoryMenu } from '../expenses/category-menu';
import { useCan } from './use-role';

type Line = Pick<TransactionRow, 'direction' | 'resolution' | 'class' | 'review_type'>;
const WAITING: readonly string[] = ['REVIEW', 'REVIEW_NO_SUGGESTION', 'PENDING', 'IGNORED'];
const DECIDED: readonly string[] = ['AUTO', 'CONFIRMED', 'MANUAL'];
/** Questions a category alone does not answer (is it a tax payment, is it the expense typed by hand): asked in the sheet, never from the list. */
const ASK_FIRST: readonly string[] = ['OUT_DUPLICATE', 'OUT_OBLIGATION', 'OUT_OBLIGATION_DIFF'];

/** An outflow nobody filed yet, ignored ones included: picking a category makes it an expense (business 12.5.2). */
export const awaitsCategory = (l: Line) => l.direction === 'OUT' && WAITING.includes(l.resolution);
/** The line is an expense already: picking a category moves it. */
export const isExpenseLine = (l: Line) => l.direction === 'OUT' && l.class === 'EXPENSE' && DECIDED.includes(l.resolution);
export const canPickCategory = (l: Line) => awaitsCategory(l) || isExpenseLine(l);

/** The "Kategorija" column of the bank-line lists: the chip and the picker of the Expenses screen. */
export function useLineCategoryColumn(spId: string, onOpen: (lineId: string) => void): GridColumn<TransactionRow> {
  const t = useT();
  const qc = useQueryClient();
  const canDecide = useCan()('review:decide');
  const { data: categories } = useCategories(spId);
  const viewOf = useCategoryView(categories);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); void qc.invalidateQueries({ queryKey: ['firm'] }); };
  const fail = (e: unknown) => { toast.error(errorText(t, e)); refresh(); };
  const undo = useMutation({
    mutationFn: (row: TransactionDetail) => decideTransaction(spId, row.id, { action: 'UNDO', expected_version: row.version }),
    onSuccess: () => { refresh(); toast.success(t('review.undone')); }, onError: fail,
  });
  const pick = useMutation({
    mutationFn: ({ row, categoryId }: { row: TransactionRow; categoryId: string | null }) =>
      decideTransaction(spId, row.id, { action: 'CATEGORIZE', expected_version: row.version, category_id: categoryId, remember: true }),
    onSuccess: (after, { row }) => {
      refresh();
      if (awaitsCategory(after)) { toast(t('statements.category_duplicate')); onOpen(row.id); return; }
      if (!awaitsCategory(row)) { toast.success(t('expenses.categorized')); return; }
      toast.success(t('statements.category_saved', { category: viewOf(after.category_id).name }), { duration: UNDO_TOAST_MS, action: { label: t('review.undo'), onClick: () => undo.mutate(after) } });
    },
    onError: fail,
  });
  const waitingText = t('statements.pick_category');
  return useMemo<GridColumn<TransactionRow>>(() => ({
    key: 'category_id', header: 'expenses.col.category', type: 'custom', width: { default: 230, min: 160 },
    render: (r) => {
      const waits = awaitsCategory(r);
      if (waits && (!canDecide || ASK_FIRST.includes(r.review_type ?? ''))) return null;
      if (!waits && !isExpenseLine(r) && !r.category_id) return null;
      return (
        <CategoryMenu
          value={r.category_id} categories={categories} viewOf={viewOf} canEdit={canDecide && canPickCategory(r) && !pick.isPending}
          placeholder={waits ? waitingText : undefined} allowNone={!waits}
          onPick={(categoryId) => { if (waits || categoryId !== r.category_id) pick.mutate({ row: r, categoryId }); }}
        />
      );
    },
    text: (r) => (r.category_id || isExpenseLine(r) ? viewOf(r.category_id).name : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [categories, canDecide, waitingText, pick.isPending, spId]);
}

const NONE = 'NONE';
/** The same picker as a form field, for the sheets of one line. */
export function LineCategoryField({ spId, line, onPick, remember = true }: { spId: string; line: TransactionRow; onPick: (categoryId: string | null) => void; remember?: boolean }) {
  const t = useT();
  const { data: categories } = useCategories(spId);
  const viewOf = useCategoryView(categories);
  const waits = awaitsCategory(line);
  const options = pickerCategories(categories).map((c) => ({ value: c.id, label: viewOf(c.id).name }));
  // An archived category is not offered, but the line that has it still says so.
  if (line.category_id && !options.some((o) => o.value === line.category_id)) options.unshift({ value: line.category_id, label: viewOf(line.category_id).name });
  if (!waits) options.push({ value: NONE, label: t('expenses.uncategorized') });
  return (
    <Field label={t('expenses.col.category')} hint={remember ? t(waits ? 'statements.category_hint' : 'statements.category_change_hint') : undefined}>
      <Combobox
        value={waits ? undefined : line.category_id ?? NONE} options={options}
        onChange={(v) => { const next = v === NONE ? null : v; if (waits || next !== line.category_id) onPick(next); }}
        placeholder={t('statements.pick_category')} searchPlaceholder={t('common.search')} emptyText={t('filter.no_values')}
      />
    </Field>
  );
}

/** Name of a category of this SP, for text (a suggestion, the decision). */
export function CategoryName({ spId, id }: { spId: string; id: string | null }) {
  const { data: categories } = useCategories(spId);
  return <>{useCategoryView(categories)(id).name}</>;
}
