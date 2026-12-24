import type { TransactionRow } from '@sp/contracts';
import { createT } from '@sp/messages';
import { I18nProvider } from '@sp/messages/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLineCategoryColumn } from './line-category';

const SP = '00000000-0000-7000-8000-000000000004';
const FUEL = '00000000-0000-7000-8000-00000000c001';
const api = vi.hoisted(() => ({ decideTransaction: vi.fn(), useCategories: vi.fn() }));
const role = vi.hoisted(() => ({ can: true }));
vi.mock('@/api', () => api);
vi.mock('./use-role', () => ({ useCan: () => () => role.can }));

const t = createT('ba');
const row = (over: Partial<TransactionRow> = {}) => ({
  id: '00000000-0000-7000-8000-00000000f001', direction: 'OUT', resolution: 'REVIEW_NO_SUGGESTION', class: null, review_type: 'OUT_CATEGORY', category_id: null, version: 3, ...over,
}) as TransactionRow;
const onOpen = vi.fn();
function Cell({ line }: { line: TransactionRow }) { return <div data-testid="cell">{useLineCategoryColumn(SP, onOpen).render?.(line)}</div>; }
const show = (line: TransactionRow) => render(
  <I18nProvider locale="ba" setLocale={() => undefined}>
    <QueryClientProvider client={new QueryClient()}><Cell line={line} /></QueryClientProvider>
  </I18nProvider>,
);
const open = (name: string) => fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'Enter' });

beforeEach(() => {
  vi.clearAllMocks();
  role.can = true;
  api.useCategories.mockReturnValue({ data: [
    { id: FUEL, name_ba: 'Gorivo', name_en: 'Fuel', color: 'red', code: null, archived: false, is_other: false },
    { id: 'old', name_ba: 'Staro', name_en: 'Old', color: 'red', code: null, archived: true, is_other: false },
    { id: 'SYS_BANK', name_ba: '', name_en: '', color: 'slate', code: 'SYS_BANK', archived: false, is_other: false },
  ] });
  api.decideTransaction.mockResolvedValue(row({ resolution: 'MANUAL', class: 'EXPENSE', category_id: FUEL, version: 4 }));
});

describe('the category column of the bank lines', () => {
  it.each(['REVIEW_NO_SUGGESTION', 'IGNORED'] as const)('offers the categories of the Expenses screen on a %s outflow and files it', async (resolution) => {
    show(row({ resolution }));
    open(t('statements.pick_category'));
    expect((await screen.findAllByRole('menuitem')).map((x) => x.textContent)).toEqual(['Gorivo', t('expense_category.sys_bank')]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Gorivo' }));
    await waitFor(() => expect(api.decideTransaction).toHaveBeenCalledWith(SP, row().id, { action: 'CATEGORIZE', expected_version: 3, category_id: FUEL, remember: true }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens the line when the server asks whether the expense was typed by hand', async () => {
    api.decideTransaction.mockResolvedValue(row({ resolution: 'REVIEW', review_type: 'OUT_DUPLICATE' }));
    show(row({ resolution: 'IGNORED' }));
    open(t('statements.pick_category'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Gorivo' }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith(row().id));
  });

  it('lets an expense go back to uncategorised', async () => {
    show(row({ resolution: 'MANUAL', class: 'EXPENSE', category_id: FUEL }));
    open(t('expenses.change_category'));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('expenses.uncategorized') }));
    await waitFor(() => expect(api.decideTransaction).toHaveBeenCalledWith(SP, row().id, expect.objectContaining({ category_id: null })));
  });

  it.each([
    ['an inflow', { direction: 'IN' }], ['a possible duplicate', { resolution: 'REVIEW', review_type: 'OUT_DUPLICATE' }], ['a possible tax payment', { resolution: 'REVIEW', review_type: 'OUT_OBLIGATION' }],
  ] as [string, Partial<TransactionRow>][])('offers nothing on %s', (_, over) => {
    show(row(over));
    expect(screen.getByTestId('cell')).toBeEmptyDOMElement();
  });

  it('shows a bank fee as a plain chip', () => {
    show(row({ resolution: 'AUTO', class: 'BANK_FEE', category_id: 'SYS_BANK' }));
    expect(screen.getByText(t('expense_category.sys_bank'))).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is read only for who may not decide', () => {
    role.can = false;
    show(row({ resolution: 'MANUAL', class: 'EXPENSE', category_id: FUEL }));
    expect(screen.getByText('Gorivo')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
