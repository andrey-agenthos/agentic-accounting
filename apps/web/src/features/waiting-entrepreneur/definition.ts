import type { FilterAst, FirmTransactionRow, OverviewRow } from '@sp/contracts';
import type { ListDefinition } from '@sp/ui';
import { UserRoundSearch } from 'lucide-react';
import { queueLineList } from '../attention/definition';

/** The tabs of "Čeka preduzetnika" (business 30.5): what the entrepreneur has to pay, and the lines they were asked about. */
export const WAITING_TABS = ['payments', 'lines'] as const;
export type WaitingTab = (typeof WAITING_TABS)[number];
/** `?tab=` when it names a tab, otherwise the first tab with rows ("Uplate" when both are empty). */
export const waitingTab = (requested: string | undefined, counts: Record<WaitingTab, number>): WaitingTab =>
  WAITING_TABS.find((x) => x === requested) ?? WAITING_TABS.find((x) => counts[x] > 0) ?? 'payments';

/** A row of "Uplate": the entrepreneur's month with the earliest unpaid due date; `email_sent_at` is the day of the email. */
export type WaitingPaymentRow = OverviewRow & { pay_due: string | null };

/** Notified and nothing due soon (R-30.14): the bucket `waiting_sp` with Uplata waiting. The summary counts the same (`month.waiting_payments`). */
export const WAITING_PAYMENTS_FILTER: FilterAst = { and: [{ bucket: { in: ['waiting_sp'] } }, { pay_state: { in: ['waiting'] } }, { sp_status: { in: ['ACTIVE'] } }] };

/** "Uplate": plain dates and no action, the move is the entrepreneur's. */
export const waitingPaymentList: ListDefinition<WaitingPaymentRow> = {
  tableKey: 'waiting-payments',
  title: 'waiting_entrepreneur.title',
  icon: UserRoundSearch,
  countLabel: 'waiting_entrepreneur.count',
  searchPlaceholder: 'waiting_entrepreneur.search',
  emptyTitle: 'waiting_entrepreneur.payments_empty_title',
  emptyBody: 'waiting_entrepreneur.payments_empty_body',
  defaultSort: [{ field: 'pay_due', direction: 'asc' }, { field: 'total_due', direction: 'desc' }, { field: 'name', direction: 'asc' }],
  columns: [
    { key: 'pay_due', header: 'waiting_entrepreneur.col.due', type: 'date', width: { default: 140, min: 110 }, sortable: true, pinned: 'left' },
    { key: 'total_due', header: 'waiting_entrepreneur.col.amount', type: 'money', align: 'end', width: { default: 150, min: 110 }, sortable: true },
    { key: 'name', header: 'waiting_entrepreneur.col.sp', type: 'text', width: { default: 280, min: 160 }, sortable: true },
    { key: 'email_sent_at', header: 'waiting_entrepreneur.col.sent', type: 'date', width: { default: 140, min: 110 }, sortable: true },
  ],
  filterFields: [
    { key: 'name', label: 'waiting_entrepreneur.col.sp', editor: 'text' },
    { key: 'pay_due', label: 'waiting_entrepreneur.col.due', editor: 'date_range' },
    { key: 'total_due', label: 'waiting_entrepreneur.col.amount', editor: 'number_range' },
    { key: 'email_sent_at', label: 'waiting_entrepreneur.col.sent', editor: 'date_range' },
  ],
  card: { title: 'name', amount: 'total_due', meta: ['pay_due', 'email_sent_at'] },
};

/** "Stavke": the lines forwarded to the entrepreneur (R-30.15), the same list "Čeka vas" shows for the member's own. */
export const WAITING_LINES_FILTER: FilterAst = { and: [{ queue: { in: ['WAITING_SP'] } }] };
export const waitingLineList: ListDefinition<FirmTransactionRow> = {
  ...queueLineList,
  tableKey: 'waiting-lines',
  title: 'waiting_entrepreneur.title',
  icon: UserRoundSearch,
  emptyTitle: 'waiting_entrepreneur.lines_empty_title',
  emptyBody: 'waiting_entrepreneur.lines_empty_body',
};
