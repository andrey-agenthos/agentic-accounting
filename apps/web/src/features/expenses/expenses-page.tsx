import { ApiError } from '@sp/api-client';
import type { ExpenseRow, ExpenseSummary, FilterAst, ListInput } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { BCP47 } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import { Button, ConfirmDialog, ListView, Money, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus, Tags } from 'lucide-react';
import { useMemo, useState } from 'react';
import { categorizeExpenses, fetchExpenseSummary, fetchSimilarCount, listExpenses, useCategories } from '@/api';
import { todayIso } from '@/shared/dates';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { useCan } from '../statements/use-role';
import { CategoriesSheet } from './categories-sheet';
import { TONE_BAR, useCategoryView } from './categories';
import { expenseList } from './definition';
import { ExpenseDialog } from './expense-dialog';
import { ExpenseSheet } from './expense-sheet';

export type ExpensesSearch = ListSearch & { month?: string | undefined; manage?: boolean | undefined; cat?: string | undefined; merge?: string | undefined };

/** First and last day of `YYYY-MM`. */
function monthBounds(month: string): { from: string; to: string } {
  const [y = 0, m = 1] = month.split('-').map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
const shiftMonth = (month: string, by: number): string => {
  const [y = 0, m = 1] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const inPeriod = (input: ListInput, from: string, to: string): ListInput => {
  const filter: FilterAst = { and: [{ date: { between: [from, to] } }, ...(input.filter?.and ?? [])] };
  return { ...input, filter };
};

const TOP = 4;

function Summary({ summary, viewOf, onReview }: { summary: ExpenseSummary; viewOf: ReturnType<typeof useCategoryView>; onReview: () => void }) {
  const { t } = useI18n();
  const total = Number(summary.total);
  const sorted = summary.by_category.filter((c) => Number(c.total) > 0);
  const top = sorted.slice(0, TOP);
  const rest = sorted.slice(TOP);
  return (
    <div className="grid flex-none gap-3 bg-surface px-4 pb-3 md:grid-cols-3 md:px-6">
      <div>
        <div className="text-[12px] text-fg-muted">{t('expenses.card_total')}</div>
        <div className="text-[22px] font-semibold leading-tight tracking-tight"><Money amount={summary.total} /></div>
        {summary.missing_rate_count > 0 ? <div className="text-[12.5px] text-st-warning">{t('expenses.missing_rate', { count: summary.missing_rate_count })}</div> : null}
      </div>
      <div>
        <div className="text-[12px] text-fg-muted">{t('expenses.card_uncategorized')}</div>
        <div className={summary.uncategorized_count > 0 ? 'text-[22px] font-semibold leading-tight tracking-tight text-st-warning' : 'text-[22px] font-semibold leading-tight tracking-tight'}>
          {summary.uncategorized_count}
        </div>
        {summary.uncategorized_count > 0 ? (
          <button type="button" className="text-[12.5px] text-accent underline-offset-2 hover:underline" onClick={onReview}>{t('expenses.review')}</button>
        ) : null}
      </div>
      <div className="min-w-0">
        <div className="text-[12px] text-fg-muted">{t('expenses.card_by_category')}</div>
        {total > 0 ? (
          <>
            <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-subtle" role="img" aria-label={t('expenses.card_by_category')}>
              {top.map((c) => <div key={c.category_id ?? 'none'} className={TONE_BAR[viewOf(c.category_id).tone]} style={{ width: `${(Number(c.total) / total) * 100}%` }} />)}
              {rest.length > 0 ? <div className="bg-line-strong" style={{ width: `${(rest.reduce((n, c) => n + Number(c.total), 0) / total) * 100}%` }} /> : null}
            </div>
            <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-fg-muted">
              {top.map((c) => <li key={c.category_id ?? 'none'} className="truncate">{viewOf(c.category_id).name}</li>)}
              {rest.length > 0 ? <li>{t('expenses.more_categories', { count: rest.length })}</li> : null}
            </ul>
          </>
        ) : (
          <div className="mt-2 text-[13px] text-fg-faint">—</div>
        )}
      </div>
    </div>
  );
}

type Pending = { row: ExpenseRow; categoryId: string | null; similar: number };

export function ExpensesPage({ spId, search, onSearch }: { spId: string; search: ExpensesSearch; onSearch: (patch: Partial<ExpensesSearch>) => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const can = useCan();
  const month = search.month ?? todayIso().slice(0, 7);
  const { from, to } = monthBounds(month);
  const { data: categories } = useCategories(spId);
  const viewOf = useCategoryView(categories);
  const { data: summary } = useQuery({ queryKey: ['sp', spId, 'expense-summary', month], queryFn: () => fetchExpenseSummary(spId, from, to) });
  const [pending, setPending] = useState<Pending | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['sp', spId] });
  const apply = useMutation({
    mutationFn: (v: { row: ExpenseRow; categoryId: string | null; similar: boolean }) => categorizeExpenses(spId, [v.row.id], v.categoryId, v.similar),
    onSuccess: () => { refresh(); setPending(null); toast(t('expenses.categorized')); },
    onError: (e) => { setPending(null); toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')); },
  });
  /** Change one, then ask "Apply to the N similar?" when there are any (business 14.3, AC-14.4). */
  const onCategory = async (row: ExpenseRow, categoryId: string | null) => {
    if (categoryId === row.category_id) return;
    try {
      const { count } = await fetchSimilarCount(spId, row.id, categoryId);
      if (count > 0) setPending({ row, categoryId, similar: count });
      else apply.mutate({ row, categoryId, similar: false });
    } catch (e) {
      toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL'));
    }
  };
  const definition = useMemo(
    () => expenseList({ t, categories, viewOf, canEdit: can('expenses:write'), onCategory: (r, c) => void onCategory(r, c) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, categories, locale, can('expenses:write')],
  );
  const entities = useMemo(
    () => ({ category_id: [...(categories ?? [])].filter((c) => !c.archived).map((c) => ({ value: c.id, label: viewOf(c.id).name, hint: '' })) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [categories, locale],
  );
  const monthLabel = new Date(`${month}-01T00:00:00Z`).toLocaleString(BCP47[locale], { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <>
      <ListView
        summary={summary ? (
          <Summary
            summary={summary}
            viewOf={viewOf}
            onReview={() => onSearch(toSearchPatch({ chips: [{ field: 'uncategorized', op: 'eq', value: true }] }))}
          />
        ) : null}
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listExpenses(spId, inPeriod(input, from, to))}
        queryScope={['sp', spId, 'expenses', month]}
        entities={entities}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={
          <>
            <div className="flex items-center gap-1" role="group" aria-label={t('expenses.period')}>
              <Button variant="ghost" size="icon-sm" aria-label={t('expenses.prev_month')} onClick={() => onSearch({ month: shiftMonth(month, -1) })}><ChevronLeft /></Button>
              <span className="min-w-28 text-center text-[13px] font-medium capitalize">{monthLabel}</span>
              <Button variant="ghost" size="icon-sm" aria-label={t('expenses.next_month')} onClick={() => onSearch({ month: shiftMonth(month, 1) })}><ChevronRight /></Button>
            </div>
            {can('categories:manage') ? <Button variant="secondary" onClick={() => onSearch({ manage: true })}><Tags />{t('categories.manage')}</Button> : null}
            {can('expenses:write') ? <Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('expenses.new')}</Button> : null}
          </>
        }
      />
      <ExpenseSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onEdit={(id) => onSearch({ edit: id })} />
      <ExpenseDialog spId={spId} open={!!search.new || !!search.edit} id={search.edit} onClose={() => onSearch({ new: undefined, edit: undefined })} />
      <CategoriesSheet
        spId={spId}
        manage={!!search.manage}
        cat={search.cat}
        merge={search.merge}
        onChange={(p) => onSearch({ ...(p.manage !== undefined ? { manage: p.manage || undefined } : {}), ...('cat' in p ? { cat: p.cat } : {}), ...('merge' in p ? { merge: p.merge } : {}) })}
      />
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title={t('expenses.similar_title', { count: pending?.similar ?? 0 })}
        description={t('expenses.similar_body', { supplier: pending?.row.supplier ?? '' })}
        confirmLabel={t('expenses.similar_all')}
        cancelLabel={t('expenses.similar_only')}
        pending={apply.isPending}
        onConfirm={() => pending && apply.mutate({ row: pending.row, categoryId: pending.categoryId, similar: true })}
      />
    </>
  );
}
