import type { CreditLedgerRow } from '@sp/contracts';
import { Coins } from 'lucide-react';
import type { ListDefinition, StatusMap } from '@sp/ui';

const REASONS: StatusMap = {
  PLAN_GRANT: { label: 'credits.reason.PLAN_GRANT', tone: 'success' },
  PURCHASE: { label: 'credits.reason.PURCHASE', tone: 'success' },
  SCAN: { label: 'credits.reason.SCAN', tone: 'neutral' },
  REFUND: { label: 'credits.reason.REFUND', tone: 'info' },
  ADJUSTMENT: { label: 'credits.reason.ADJUSTMENT', tone: 'warning' },
};

/** The firm's credit ledger (business 9.5): every grant, purchase, scan and refund. */
export const creditLedgerDef: ListDefinition<CreditLedgerRow> = {
  tableKey: 'credit-ledger',
  title: 'credits.ledger',
  icon: Coins,
  countLabel: 'credits.count',
  searchPlaceholder: 'credits.search',
  emptyTitle: 'credits.empty_title',
  emptyBody: 'credits.empty_body',
  defaultSort: [{ field: 'at', direction: 'desc' }],
  columns: [
    { key: 'at', header: 'credits.col.at', type: 'date', width: { default: 130, min: 100 }, sortable: true, pinned: 'left' },
    { key: 'reason', header: 'credits.col.reason', type: 'status', width: { default: 170, min: 120 }, sortable: true, statuses: REASONS },
    { key: 'delta', header: 'credits.col.delta', type: 'number', width: { default: 110, min: 80 }, sortable: true, align: 'end' },
    { key: 'member', header: 'credits.col.member', type: 'text', width: { default: 180, min: 110 } },
    { key: 'sp_name', header: 'credits.col.sp', type: 'text', width: { default: 200, min: 110 } },
    { key: 'note', header: 'credits.col.note', type: 'text', width: { default: 180, min: 100 }, hidden: true },
  ],
  filterFields: [
    { key: 'reason', label: 'credits.col.reason', editor: 'multi_select', options: ['PLAN_GRANT', 'PURCHASE', 'SCAN', 'REFUND', 'ADJUSTMENT'].map((k) => ({ value: k, label: `credits.reason.${k}` as 'credits.reason.SCAN' })) },
    { key: 'at', label: 'credits.col.at', editor: 'date_range' },
  ],
  card: { title: 'reason', subtitle: 'sp_name', amount: 'delta', meta: ['at', 'member'] },
};
