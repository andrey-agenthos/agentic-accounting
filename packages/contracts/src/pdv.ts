import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

/** PDV of an SP in the PDV system (business 26.5): the month, supplier invoices and the accountant's correction. */
const msg = (k: MessageKey) => ({ message: k });
const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg('common.required'));
const PeriodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, msg('common.required'));
const YearSchema = z.number().int().min(2000).max(2100);
/** "1.234,56" or "1234.56" as typed; the server stores a decimal string. */
const AmountInputSchema = z.string().trim().regex(/^-?\d{1,10}([.,]\d{1,2})?$/, msg('settings.err_money'));

/* ---------------- the month (26.5.5) ---------------- */

export const VatMonthSchema = z.object({
  period: PeriodSchema,
  /** False when the SP was not in PDV in the month: every figure is 0 and the credit passes through. */
  in_pdv: z.boolean(),
  output: MoneyStringSchema,
  input: MoneyStringSchema,
  adjustment: MoneyStringSchema,
  adjustment_reason: z.string().nullable(),
  credit_in: MoneyStringSchema,
  net: MoneyStringSchema,
  due: MoneyStringSchema,
  credit_out: MoneyStringSchema,
  invoices: z.number().int(),
  supplier_invoices: z.number().int(),
});
export type VatMonth = z.infer<typeof VatMonthSchema>;
export const VatYearSchema = z.object({ year: z.number().int(), months: z.array(VatMonthSchema) });
export type VatYear = z.infer<typeof VatYearSchema>;

export const VatAdjustmentSetSchema = z.object({
  period: PeriodSchema,
  /** Signed; '0' (or empty with no reason) removes the correction. */
  amount: AmountInputSchema,
  reason: z.string().trim().max(500),
}).refine((v) => Number(v.amount.replace(',', '.')) === 0 || v.reason.length > 0, { path: ['reason'], ...msg('pdv.err_reason') });

/* ---------------- supplier invoices (26.5.3) ---------------- */

export const SupplierInvoiceRowSchema = z.object({
  id: IdSchema,
  supplier_name: z.string(),
  supplier_tax_id: z.string().nullable(),
  number: z.string(),
  invoice_date: z.string(),
  received_date: z.string(),
  due_date: z.string().nullable(),
  net_amount: MoneyStringSchema,
  vat_amount: MoneyStringSchema,
  vat_deductible: z.boolean(),
  total: MoneyStringSchema,
  note: z.string().nullable(),
  version: z.number().int(),
});
export type SupplierInvoiceRow = z.infer<typeof SupplierInvoiceRowSchema>;

export const SupplierInvoiceFieldsSchema = z.object({
  supplier_name: z.string().trim().min(1, msg('pdv.err_supplier')).max(200),
  supplier_tax_id: z.string().trim().max(20).optional(),
  number: z.string().trim().min(1, msg('pdv.err_number')).max(60),
  invoice_date: DateSchema,
  received_date: DateSchema,
  due_date: DateSchema.or(z.literal('')).optional(),
  net_amount: AmountInputSchema,
  vat_amount: AmountInputSchema,
  vat_deductible: z.boolean(),
  note: z.string().trim().max(500).optional(),
}).refine((v) => v.received_date >= v.invoice_date, { path: ['received_date'], ...msg('pdv.err_received') });
export type SupplierInvoiceFields = z.infer<typeof SupplierInvoiceFieldsSchema>;
export const SupplierInvoiceUpdateSchema = z.object({ fields: SupplierInvoiceFieldsSchema, expected_version: z.number().int().min(1) });

export const SUPPLIER_INVOICE_LIST_FIELDS = {
  supplier_name: { type: 'text', sortable: true, filterable: true },
  number: { type: 'text', sortable: true, filterable: true },
  invoice_date: { type: 'date', sortable: true, filterable: true },
  received_date: { type: 'date', sortable: true, filterable: true },
  net_amount: { type: 'money', sortable: true, filterable: true },
  vat_amount: { type: 'money', sortable: true, filterable: true },
  total: { type: 'money', sortable: true, filterable: true },
  vat_deductible: { type: 'boolean', sortable: true, filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

const SupplierInvoiceParamsSchema = SpParamsSchema.extend({ id: IdSchema });

export const pdvYear = defineOperation({
  name: 'pdv.year', method: 'POST', path: '/sp/:spId/pdv/year', scope: 'sp', permission: 'taxes:read',
  params: SpParamsSchema, body: z.object({ year: YearSchema }), output: VatYearSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const pdvSetAdjustment = defineOperation({
  name: 'pdv.set_adjustment', method: 'PUT', path: '/sp/:spId/pdv/adjustment', scope: 'sp', permission: 'taxes:write',
  params: SpParamsSchema, body: VatAdjustmentSetSchema, output: VatYearSchema, read: false,
  errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'], events: ['vat_adjustment.set'],
});
export const supplierInvoicesList = defineOperation({
  name: 'supplier_invoices.list', method: 'POST', path: '/sp/:spId/supplier-invoices/query', scope: 'sp', permission: 'taxes:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(SupplierInvoiceRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const supplierInvoicesGet = defineOperation({
  name: 'supplier_invoices.get', method: 'GET', path: '/sp/:spId/supplier-invoices/:id', scope: 'sp', permission: 'taxes:read',
  params: SupplierInvoiceParamsSchema, output: SupplierInvoiceRowSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const supplierInvoicesCreate = defineOperation({
  name: 'supplier_invoices.create', method: 'POST', path: '/sp/:spId/supplier-invoices', scope: 'sp', permission: 'taxes:write',
  params: SpParamsSchema, body: SupplierInvoiceFieldsSchema, output: SupplierInvoiceRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'], events: ['supplier_invoice.created'],
});
export const supplierInvoicesUpdate = defineOperation({
  name: 'supplier_invoices.update', method: 'PUT', path: '/sp/:spId/supplier-invoices/:id', scope: 'sp', permission: 'taxes:write',
  params: SupplierInvoiceParamsSchema, body: SupplierInvoiceUpdateSchema, output: SupplierInvoiceRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['supplier_invoice.updated'],
});
export const supplierInvoicesDelete = defineOperation({
  name: 'supplier_invoices.delete', method: 'DELETE', path: '/sp/:spId/supplier-invoices/:id', scope: 'sp', permission: 'taxes:write',
  params: SupplierInvoiceParamsSchema, output: z.object({ ok: z.literal(true) }), read: false,
  errors: ['NOT_FOUND', 'FORBIDDEN'], events: ['supplier_invoice.deleted'],
});
