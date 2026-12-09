import type { EmailMessageRow } from '@sp/contracts';

/** A row as the screen shows it: the reason code is turned into text before it gets here. */
export type InboxRow = EmailMessageRow & { reason_text: string };
import { EMAIL_MESSAGE_REASONS, EMAIL_MESSAGE_STATUSES } from '@sp/contracts';
import { Inbox } from 'lucide-react';
import type { ListDefinition, StatusMap } from '@sp/ui';

const STATUS: StatusMap = {
  HELD: { label: 'email_messages.status.HELD', tone: 'warning' },
  IMPORTED: { label: 'email_messages.status.IMPORTED', tone: 'success' },
  REJECTED: { label: 'email_messages.status.REJECTED', tone: 'danger' },
  DECLINED: { label: 'email_messages.status.DECLINED', tone: 'muted' },
  EXPIRED: { label: 'email_messages.status.EXPIRED', tone: 'muted' },
};
const statusOptions = EMAIL_MESSAGE_STATUSES.map((k) => ({ value: k, label: `email_messages.status.${k}` as 'email_messages.status.HELD' }));
const reasonOptions = EMAIL_MESSAGE_REASONS.map((k) => ({ value: k, label: `email_messages.reason.${k}` as 'email_messages.reason.OTHER' }));

/** "Pristigla pošta" (business 25.9): everything that arrived on the firm address; the tab Na čekanju is the one that needs a person. */
export const emailMessagesListDef: ListDefinition<InboxRow> = {
  tableKey: 'email-messages',
  title: 'email_messages.title',
  icon: Inbox,
  countLabel: 'email_messages.count',
  searchPlaceholder: 'email_messages.search',
  emptyTitle: 'email_messages.empty_title',
  emptyBody: 'email_messages.empty_body',
  defaultSort: [{ field: 'received_at', direction: 'desc' }],
  columns: [
    { key: 'received_at', header: 'email_messages.col.received', type: 'date', width: { default: 130, min: 100 }, sortable: true, pinned: 'left' },
    { key: 'from_address', header: 'email_messages.col.from', type: 'text', width: { default: 240, min: 160 }, sortable: true },
    { key: 'subject', header: 'email_messages.col.subject', type: 'text', width: { default: 260, min: 140 }, sortable: true },
    { key: 'file_names', header: 'email_messages.col.files', type: 'text', width: { default: 220, min: 120 } },
    { key: 'status', header: 'email_messages.col.status', type: 'status', width: { default: 130, min: 100 }, sortable: true, statuses: STATUS },
    { key: 'reason_text', header: 'email_messages.col.reason', type: 'text', width: { default: 260, min: 140 } },
  ],
  filterFields: [
    { key: 'status', label: 'email_messages.col.status', editor: 'multi_select', options: statusOptions },
    { key: 'reason', label: 'email_messages.col.reason', editor: 'multi_select', options: reasonOptions },
    { key: 'from_address', label: 'email_messages.col.from', editor: 'text' },
    { key: 'received_at', label: 'email_messages.col.received', editor: 'date_range' },
  ],
  statusTabs: { field: 'status', options: (['HELD', 'IMPORTED', 'DECLINED', 'REJECTED'] as const).map((k) => ({ value: k, label: `email_messages.status.${k}` as const })), allLabel: 'email_messages.tab.all' },
  card: { title: 'from_address', subtitle: 'subject', badge: 'status', meta: ['received_at', 'file_names'] },
};

const { statusTabs: _tabs, ...heldBase } = emailMessagesListDef;
/** The held mail as "Čeka vas" shows it: the same list with its own title and without the status tabs. */
export const embeddedHeldList: ListDefinition<InboxRow> = { ...heldBase, tableKey: 'attention-email', title: 'attention.title', emptyTitle: 'attention.empty_title', emptyBody: 'attention.empty_body', filterFields: heldBase.filterFields.filter((f) => f.key !== 'status') };
