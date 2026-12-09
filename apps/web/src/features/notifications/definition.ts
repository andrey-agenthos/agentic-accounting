import type { NotificationRow } from '@sp/contracts';
import { Bell } from 'lucide-react';
import type { ListDefinition, StatusMap } from '@sp/ui';

const SEVERITY: StatusMap = {
  INFO: { label: 'notifications.severity.INFO', tone: 'info' },
  WARNING: { label: 'notifications.severity.WARNING', tone: 'warning' },
  CRITICAL: { label: 'notifications.severity.CRITICAL', tone: 'danger' },
};
const STATUS: StatusMap = {
  UNREAD: { label: 'notifications.status.UNREAD', tone: 'progress' },
  READ: { label: 'notifications.status.READ', tone: 'muted' },
  DONE: { label: 'notifications.status.DONE', tone: 'success' },
  DISMISSED: { label: 'notifications.status.DISMISSED', tone: 'muted' },
};
const opts = (prefix: string, keys: string[]) => keys.map((k) => ({ value: k, label: `${prefix}.${k}` as 'notifications.severity.INFO' }));

/**
 * The full "Obavještenja" page (business 18.4): the news feed, Sve · Nepročitano. Work to do (deadlines, what is critical)
 * is "Čeka vas"; a notification only points there.
 */
export const notificationsListDef: ListDefinition<NotificationRow> = {
  tableKey: 'notifications',
  title: 'notifications.title',
  icon: Bell,
  countLabel: 'notifications.count',
  searchPlaceholder: 'notifications.search',
  emptyTitle: 'notifications.empty_title',
  emptyBody: 'notifications.empty_body',
  defaultSort: [{ field: 'created_at', direction: 'desc' }],
  columns: [
    { key: 'title', header: 'notifications.col.message', type: 'text', width: { default: 280, min: 160 }, pinned: 'left' },
    { key: 'body', header: 'notifications.col.body', type: 'text', width: { default: 380, min: 200 } },
    { key: 'severity', header: 'notifications.col.severity', type: 'status', width: { default: 130, min: 100 }, sortable: true, statuses: SEVERITY },
    { key: 'sp_name', header: 'notifications.col.sp', type: 'text', width: { default: 180, min: 110 } },
    { key: 'due_date', header: 'notifications.col.due', type: 'date', width: { default: 120, min: 100 }, sortable: true },
    { key: 'status', header: 'notifications.col.status', type: 'status', width: { default: 130, min: 100 }, sortable: true, statuses: STATUS },
    { key: 'created_at', header: 'notifications.col.created', type: 'date', width: { default: 130, min: 100 }, sortable: true },
  ],
  filterFields: [
    { key: 'severity', label: 'notifications.col.severity', editor: 'multi_select', options: opts('notifications.severity', ['INFO', 'WARNING', 'CRITICAL']) },
    { key: 'status', label: 'notifications.col.status', editor: 'multi_select', options: opts('notifications.status', ['UNREAD', 'READ', 'DONE']) },
    { key: 'due_date', label: 'notifications.col.due', editor: 'date_range' },
    { key: 'created_at', label: 'notifications.col.created', editor: 'date_range' },
  ],
  builtinViews: [
    { id: 'all', label: 'notifications.tab.all', chips: [] },
    { id: 'unread', label: 'notifications.tab.unread', chips: [{ field: 'status', op: 'in', value: ['UNREAD'] }] },
  ],
  card: { title: 'title', subtitle: 'body', badge: 'severity', meta: ['sp_name', 'created_at'] },
};
