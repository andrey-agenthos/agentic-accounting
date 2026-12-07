import { UsersRound } from 'lucide-react';
import type { ListDefinition } from '@sp/ui';
import type { TeamListRow } from '@/api';

const statuses = {
  ACTIVE: { label: 'member_status.ACTIVE', tone: 'success' },
  INVITED: { label: 'member_status.INVITED', tone: 'info' },
  DISABLED: { label: 'member_status.DISABLED', tone: 'muted' },
} as const;
const roles = {
  OWNER: { label: 'role.OWNER', tone: 'progress' },
  ACCOUNTANT: { label: 'role.ACCOUNTANT', tone: 'neutral' },
} as const;

export const teamListDef: ListDefinition<TeamListRow> = {
  tableKey: 'team',
  title: 'team.title',
  icon: UsersRound,
  countLabel: 'team.count',
  searchPlaceholder: 'team.search',
  emptyTitle: 'team.empty_title',
  emptyBody: 'team.empty_body',
  defaultSort: [{ field: 'display_name', direction: 'asc' }],
  columns: [
    { key: 'display_name', header: 'team.col.name', type: 'text', width: { default: 240, min: 160 }, sortable: true, pinned: 'left' },
    { key: 'email', header: 'team.col.email', type: 'text', width: { default: 260, min: 160 }, sortable: true },
    { key: 'role', header: 'team.col.role', type: 'status', width: { default: 140, min: 100 }, sortable: true, statuses: roles },
    { key: 'status', header: 'team.col.status', type: 'status', width: { default: 140, min: 100 }, sortable: true, statuses },
    { key: 'assigned_count', header: 'team.col.assigned', type: 'number', width: { default: 130, min: 90 }, sortable: true, align: 'end' },
    { key: 'expires_at', header: 'team.col.expires', type: 'date', width: { default: 140, min: 100 }, sortable: true },
  ],
  filterFields: [
    { key: 'role', label: 'team.col.role', editor: 'multi_select', options: [{ value: 'OWNER', label: 'role.OWNER' }, { value: 'ACCOUNTANT', label: 'role.ACCOUNTANT' }] },
    { key: 'status', label: 'team.col.status', editor: 'multi_select', options: [
      { value: 'ACTIVE', label: 'member_status.ACTIVE' }, { value: 'INVITED', label: 'member_status.INVITED' }, { value: 'DISABLED', label: 'member_status.DISABLED' },
    ] },
  ],
  builtinViews: [{ id: 'invited', label: 'member_status.INVITED', chips: [{ field: 'status', op: 'in', value: ['INVITED'] }] }],
  card: { title: 'display_name', subtitle: 'email', badge: 'status', meta: ['role', 'assigned_count'] },
};
