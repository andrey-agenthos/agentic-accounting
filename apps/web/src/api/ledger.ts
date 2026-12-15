import {
  categoriesArchive, categoriesCreate, categoriesFirmList, categoriesMerge, categoriesRestore, categoriesUpdate,
  expenseCategoriesList, expensesCategorize, expensesCreate, expensesDelete, expensesGet, expensesLinkCandidates, expensesList, expensesSimilar,
  expensesSummary, expensesUpdate,
  incomeBookCreate, incomeBookFromPayment, incomeBookGet, incomeBookList, incomeBookStorno, incomeBookSummary, incomeBookUpdate,
  type ExpenseCategory, type ExpenseDetail, type ExpenseInput, type ExpenseRow, type ExpenseSummary, type IncomeEntryDetail, type IncomeEntryInput,
  type IncomeEntryRow, type IncomeSummary, type KrColumn, type LinkCandidate, type ListInput, type ListOutput,
} from '@sp/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** Income book (business 13). */
export const listIncome = (spId: string, input: ListInput): Promise<ListOutput<IncomeEntryRow>> => api.call(incomeBookList, { params: { spId }, body: input });
export const fetchIncomeSummary = (spId: string, year: number): Promise<IncomeSummary> => api.call(incomeBookSummary, { params: { spId }, body: { year } });
export const fetchIncomeEntry = (spId: string, id: string): Promise<IncomeEntryDetail> => api.call(incomeBookGet, { params: { spId, id } });
export const createIncomeEntry = (spId: string, input: IncomeEntryInput): Promise<IncomeEntryDetail> => api.call(incomeBookCreate, { params: { spId }, body: input });
export const updateIncomeEntry = (
  spId: string, id: string, version: number, input: { description: string; column: IncomeEntryInput['column']; posted_at?: string; amount?: string },
): Promise<IncomeEntryDetail> => api.call(incomeBookUpdate, { params: { spId, id }, body: { ...input, column: input.column ?? 'services', expected_version: version } });
export const stornoIncomeEntry = (spId: string, id: string): Promise<IncomeEntryDetail> => api.call(incomeBookStorno, { params: { spId, id } });
export const addPaymentToBook = (spId: string, paymentId: string): Promise<IncomeEntryDetail> => api.call(incomeBookFromPayment, { params: { spId }, body: { payment_id: paymentId } });

/** Expenses and categories (business 14). */
export const listExpenses = (spId: string, input: ListInput): Promise<ListOutput<ExpenseRow>> => api.call(expensesList, { params: { spId }, body: input });
export const fetchExpenseSummary = (spId: string, from: string, to: string): Promise<ExpenseSummary> => api.call(expensesSummary, { params: { spId }, body: { from, to } });
export const fetchExpense = (spId: string, id: string): Promise<ExpenseDetail> => api.call(expensesGet, { params: { spId, id } });
export const createExpense = (spId: string, input: ExpenseInput): Promise<ExpenseDetail> => api.call(expensesCreate, { params: { spId }, body: input });
export const updateExpense = (
  spId: string, id: string, version: number,
  input: {
    title: string; category_id: string | null; supplier?: string | null; notes?: string | null; date?: string; amount?: string; currency?: 'BAM' | 'EUR' | 'USD';
    book_column?: KrColumn | null; deductible_share?: string | null; vat_amount?: string; supplier_invoice_id?: string | null;
  },
): Promise<ExpenseDetail> => api.call(expensesUpdate, { params: { spId, id }, body: { ...input, expected_version: version } });
export const deleteExpense = (spId: string, id: string) => api.call(expensesDelete, { params: { spId, id } });
export const categorizeExpenses = (spId: string, ids: string[], categoryId: string | null, applyToSimilar = false) =>
  api.call(expensesCategorize, { params: { spId }, body: { ids, category_id: categoryId, apply_to_similar: applyToSimilar } });
export const fetchSimilarCount = (spId: string, id: string, categoryId: string | null) =>
  api.call(expensesSimilar, { params: { spId, id }, body: { category_id: categoryId } });
export const fetchLinkCandidates = async (spId: string, date: string, amount: string, currency: 'BAM' | 'EUR' | 'USD'): Promise<LinkCandidate[]> =>
  (await api.call(expensesLinkCandidates, { params: { spId }, body: { date, amount, currency } })).items;

export const fetchCategories = async (spId: string): Promise<ExpenseCategory[]> => (await api.call(expenseCategoriesList, { params: { spId } })).items;
export const fetchFirmCategories = async (): Promise<ExpenseCategory[]> => (await api.call(categoriesFirmList, {})).items;
type CategoryBook = { book_column?: KrColumn | null; deductible_share?: string | null };
export const createCategory = (input: { name_ba: string; name_en: string; description?: string; color?: ExpenseCategory['color']; parent_id?: string | null; sp_id?: string | null } & CategoryBook) =>
  api.call(categoriesCreate, { body: { description: '', color: 'slate', ...input } });
export const updateCategory = (c: Pick<ExpenseCategory, 'id' | 'version'>, patch: { name_ba?: string; name_en?: string; description?: string; color?: ExpenseCategory['color'] } & CategoryBook) =>
  api.call(categoriesUpdate, { params: { id: c.id }, body: { ...patch, expected_version: c.version } });
export const archiveCategory = (c: Pick<ExpenseCategory, 'id' | 'version'>) => api.call(categoriesArchive, { params: { id: c.id }, body: { expected_version: c.version } });
export const restoreCategory = (c: Pick<ExpenseCategory, 'id' | 'version'>) => api.call(categoriesRestore, { params: { id: c.id }, body: { expected_version: c.version } });
export const mergeCategory = (c: Pick<ExpenseCategory, 'id' | 'version'>, intoId: string) =>
  api.call(categoriesMerge, { params: { id: c.id }, body: { into_id: intoId, expected_version: c.version } });

/** Categories for the pickers and the chips of one SP; shared through the `sp` query prefix so every mutation refreshes them. */
export function useCategories(spId: string) {
  return useQuery({ queryKey: ['sp', spId, 'categories'], queryFn: () => fetchCategories(spId), staleTime: 60_000 });
}
