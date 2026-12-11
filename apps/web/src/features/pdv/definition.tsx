import type { SupplierInvoiceRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import type { ListDefinition } from '@sp/ui';
import { Percent, ReceiptText } from 'lucide-react';
import type { VatMonthRow } from '@/api';

const money = (key: string, header: MessageKey, extra: object = {}) =>
  ({ key, header, type: 'money' as const, width: { default: 130, min: 100 }, sortable: true, align: 'end' as const, aggregate: 'sum' as const, ...extra });

/** The PDV months of a year (business 26.5.5): output − input + correction − credit carried in = owed, or carried on. */
export const vatMonthsList = (): ListDefinition<VatMonthRow> => ({
  tableKey: 'pdv-months',
  title: 'pdv.title',
  icon: Percent,
  countLabel: 'pdv.months_count',
  searchPlaceholder: 'pdv.search_months',
  emptyTitle: 'pdv.empty_title',
  emptyBody: 'pdv.empty_body',
  defaultSort: [{ field: 'period', direction: 'asc' }],
  columns: [
    { key: 'period', header: 'pdv.col.period', type: 'code', width: { default: 100, min: 80 }, sortable: true, pinned: 'left' },
    money('output', 'pdv.col.output'),
    money('input', 'pdv.col.input'),
    money('adjustment', 'pdv.col.adjustment'),
    { ...money('credit_in', 'pdv.col.credit_in'), aggregate: undefined },
    money('due', 'pdv.col.due'),
    { ...money('credit_out', 'pdv.col.credit_out'), aggregate: undefined },
    { key: 'supplier_invoices', header: 'pdv.col.supplier_invoices', type: 'number', width: { default: 110, min: 80 }, sortable: true, align: 'end', hidden: true },
    {
      key: 'in_pdv', header: 'pdv.col.in_pdv', type: 'status', width: { default: 120, min: 100 },
      statuses: { true: { label: 'pdv.in_pdv', tone: 'success' }, false: { label: 'pdv.not_in_pdv', tone: 'muted' } },
    },
  ],
  filterFields: [
    { key: 'due', label: 'pdv.col.due', editor: 'number_range' },
  ],
  card: { title: 'period', amount: 'due', badge: 'in_pdv', meta: ['output', 'input'] },
});

/** Ulazne fakture (business 26.5.3): the supplier invoices whose PDV is deducted in the month they are received. */
export const supplierInvoicesList = (): ListDefinition<SupplierInvoiceRow> => ({
  tableKey: 'pdv-supplier-invoices',
  title: 'pdv.title',
  icon: ReceiptText,
  countLabel: 'pdv.supplier_count',
  searchPlaceholder: 'pdv.search_supplier',
  emptyTitle: 'pdv.supplier_empty_title',
  emptyBody: 'pdv.supplier_empty_body',
  defaultSort: [{ field: 'received_date', direction: 'desc' }],
  columns: [
    { key: 'received_date', header: 'pdv.col.received_date', type: 'date', width: { default: 120, min: 100 }, sortable: true, pinned: 'left' },
    { key: 'supplier_name', header: 'pdv.col.supplier', type: 'text', width: { default: 240, min: 160 }, sortable: true },
    { key: 'number', header: 'pdv.col.number', type: 'code', width: { default: 130, min: 90 }, sortable: true },
    { key: 'invoice_date', header: 'pdv.col.invoice_date', type: 'date', width: { default: 120, min: 100 }, sortable: true },
    money('net_amount', 'pdv.col.net'),
    money('vat_amount', 'pdv.col.vat'),
    money('total', 'pdv.col.total'),
    {
      key: 'vat_deductible', header: 'pdv.col.deductible', type: 'status', width: { default: 130, min: 100 },
      statuses: { true: { label: 'pdv.deductible', tone: 'success' }, false: { label: 'pdv.not_deductible', tone: 'muted' } },
    },
  ],
  filterFields: [
    { key: 'received_date', label: 'pdv.col.received_date', editor: 'date_range' },
    { key: 'supplier_name', label: 'pdv.col.supplier', editor: 'text' },
    { key: 'vat_amount', label: 'pdv.col.vat', editor: 'number_range' },
    { key: 'vat_deductible', label: 'pdv.col.deductible', editor: 'boolean' },
  ],
  card: { title: 'supplier_name', subtitle: 'received_date', amount: 'vat_amount', badge: 'vat_deductible', meta: ['number', 'total'] },
});
