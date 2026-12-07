import type { CustomerRow } from '@sp/contracts';
import { Users } from 'lucide-react';
import type { ListDefinition } from '@sp/ui';

const typeOptions = [
  { value: 'DOMESTIC_COMPANY', label: 'customer_type.DOMESTIC_COMPANY' },
  { value: 'DOMESTIC_PERSON', label: 'customer_type.DOMESTIC_PERSON' },
  { value: 'FOREIGN', label: 'customer_type.FOREIGN' },
] as const;

export const customerList: ListDefinition<CustomerRow> = {
  tableKey: 'customers',
  title: 'customers.title',
  icon: Users,
  countLabel: 'customers.count',
  searchPlaceholder: 'customers.search',
  emptyTitle: 'customers.empty_title',
  emptyBody: 'customers.empty_body',
  defaultSort: [{ field: 'name', direction: 'asc' }],
  columns: [
    { key: 'name', header: 'customers.col.name', type: 'text', width: { default: 280, min: 160 }, sortable: true, pinned: 'left' },
    {
      key: 'type', header: 'customers.col.kind', type: 'status', width: { default: 130, min: 100 }, sortable: true,
      statuses: {
        DOMESTIC_COMPANY: { label: 'customer_type.DOMESTIC_COMPANY', tone: 'neutral' },
        DOMESTIC_PERSON: { label: 'customer_type.DOMESTIC_PERSON', tone: 'neutral' },
        FOREIGN: { label: 'customer_type.FOREIGN', tone: 'info' },
      },
    },
    { key: 'tax_id', header: 'customers.col.jib', type: 'code', width: { default: 150, min: 110 } },
    { key: 'city', header: 'customers.col.city', type: 'text', width: { default: 150, min: 100 }, sortable: true },
    { key: 'country', header: 'customers.col.country', type: 'text', width: { default: 100, min: 70 }, sortable: true },
    { key: 'email', header: 'customers.col.email', type: 'text', width: { default: 240, min: 140 }, hidden: true },
    { key: 'invoices_count', header: 'customers.col.invoices', type: 'number', width: { default: 110, min: 80 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'open_amount', header: 'customers.col.open', type: 'money', currencyKey: 'default_currency', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'last_invoice_at', header: 'customers.col.last', type: 'date', width: { default: 140, min: 100 }, sortable: true },
  ],
  filterFields: [
    { key: 'type', label: 'customers.col.kind', editor: 'multi_select', options: typeOptions },
    { key: 'city', label: 'customers.col.city', editor: 'text' },
    { key: 'open_amount', label: 'customers.col.open', editor: 'number_range' },
    { key: 'last_invoice_at', label: 'customers.col.last', editor: 'date_range' },
  ],
  builtinViews: [
    { id: 'foreign', label: 'customers.view_foreign', chips: [{ field: 'type', op: 'in', value: ['FOREIGN'] }] },
    { id: 'archived', label: 'customers.view_archived', chips: [{ field: 'archived', op: 'eq', value: true }] },
  ],
  card: { title: 'name', subtitle: 'city', amount: 'open_amount', badge: 'type', meta: ['invoices_count', 'last_invoice_at'] },
};
