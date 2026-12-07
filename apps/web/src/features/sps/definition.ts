import { Briefcase } from 'lucide-react';
import type { ListDefinition } from '@sp/ui';
import type { SpListRow } from '@/api';

const spStatuses = {
  DRAFT: { label: 'sp_status.DRAFT', tone: 'warning' },
  ACTIVE: { label: 'sp_status.ACTIVE', tone: 'success' },
  PAUSED: { label: 'sp_status.PAUSED', tone: 'progress' },
  CLOSED: { label: 'sp_status.CLOSED', tone: 'muted' },
  ENDED: { label: 'sp_status.ENDED', tone: 'muted' },
} as const;
const userStates = {
  NOT_INVITED: { label: 'sp_user_state.NOT_INVITED', tone: 'muted' },
  INVITED: { label: 'sp_user_state.INVITED', tone: 'info' },
  ACTIVE: { label: 'sp_user_state.ACTIVE', tone: 'success' },
  DISABLED: { label: 'sp_user_state.DISABLED', tone: 'danger' },
} as const;

const options = <T extends Record<string, { label: never | string }>>(map: T) =>
  Object.entries(map).map(([value, v]) => ({ value, label: v.label as never }));

export const spList: ListDefinition<SpListRow> = {
  tableKey: 'sps',
  title: 'sps.title',
  icon: Briefcase,
  countLabel: 'sps.count',
  searchPlaceholder: 'sps.search',
  emptyTitle: 'sps.empty_title',
  emptyBody: 'sps.empty_body',
  defaultSort: [{ field: 'name', direction: 'asc' }],
  columns: [
    { key: 'name', header: 'sps.col.name', type: 'text', width: { default: 280, min: 160 }, sortable: true, pinned: 'left' },
    { key: 'jib', header: 'sps.col.jib', type: 'code', width: { default: 150, min: 110 } },
    { key: 'owner_name', header: 'sps.col.owner', type: 'text', width: { default: 200, min: 120 }, sortable: true },
    { key: 'municipality', header: 'sps.col.municipality', type: 'text', width: { default: 160, min: 100 }, sortable: true },
    { key: 'status', header: 'sps.col.status', type: 'status', width: { default: 140, min: 100 }, sortable: true, statuses: spStatuses },
    { key: 'user_state', header: 'sps.col.user', type: 'status', width: { default: 140, min: 100 }, sortable: true, statuses: userStates },
    { key: 'assignee_names', header: 'sps.col.assignees', type: 'text', width: { default: 200, min: 120 } },
  ],
  filterFields: [
    { key: 'status', label: 'sps.col.status', editor: 'multi_select', options: options(spStatuses) },
    { key: 'user_state', label: 'sps.col.user', editor: 'multi_select', options: options(userStates) },
    { key: 'municipality', label: 'sps.col.municipality', editor: 'text' },
  ],
  builtinViews: [
    { id: 'drafts', label: 'sps.view_drafts', chips: [{ field: 'status', op: 'in', value: ['DRAFT'] }] },
    { id: 'unassigned', label: 'sps.view_unassigned', chips: [{ field: 'unassigned', op: 'eq', value: true }] },
  ],
  card: { title: 'name', subtitle: 'owner_name', badge: 'status', meta: ['jib', 'user_state'] },
};
