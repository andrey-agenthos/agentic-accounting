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

export const CATEGORY_STATUSES = {
  SMALL_LUMP_SUM: { label: 'sp_flag.small', tone: 'neutral' },
  STANDARD: { label: 'sp_flag.standard', tone: 'info' },
} as const;
export const PDV_STATUS_TONES = {
  NOT_IN_PDV: { label: 'pdv_status.NOT_IN_PDV', tone: 'muted' },
  IN_PDV: { label: 'sp_flag.pdv', tone: 'sent' },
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
    { key: 'tax_regime', header: 'sps.col.category', type: 'status', width: { default: 120, min: 90 }, sortable: true, statuses: CATEGORY_STATUSES },
    { key: 'pdv_status', header: 'sps.col.pdv', type: 'status', width: { default: 120, min: 90 }, sortable: true, statuses: PDV_STATUS_TONES },
    { key: 'status', header: 'sps.col.status', type: 'status', width: { default: 140, min: 100 }, sortable: true, statuses: spStatuses },
    { key: 'user_state', header: 'sps.col.user', type: 'status', width: { default: 140, min: 100 }, sortable: true, statuses: userStates },
    { key: 'assignee_names', header: 'sps.col.assignees', type: 'text', width: { default: 200, min: 120 } },
  ],
  filterFields: [
    { key: 'status', label: 'sps.col.status', editor: 'multi_select', options: options(spStatuses) },
    { key: 'user_state', label: 'sps.col.user', editor: 'multi_select', options: options(userStates) },
    { key: 'tax_regime', label: 'sps.col.category', editor: 'multi_select', options: options(CATEGORY_STATUSES) },
    { key: 'pdv_status', label: 'sps.col.pdv', editor: 'multi_select', options: options(PDV_STATUS_TONES) },
    { key: 'municipality', label: 'sps.col.municipality', editor: 'text' },
  ],
  builtinViews: [
    { id: 'drafts', label: 'sps.view_drafts', chips: [{ field: 'status', op: 'in', value: ['DRAFT'] }] },
    { id: 'unassigned', label: 'sps.view_unassigned', chips: [{ field: 'unassigned', op: 'eq', value: true }] },
  ],
  card: { title: 'name', subtitle: 'owner_name', badge: 'status', meta: ['tax_regime', 'pdv_status', 'jib', 'user_state'] },
};
