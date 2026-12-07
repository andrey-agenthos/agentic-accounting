import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { CurrencySchema, IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });

export const CUSTOMER_TYPES = ['DOMESTIC_COMPANY', 'DOMESTIC_PERSON', 'FOREIGN'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];
export const INCOME_COLUMNS = ['services', 'goods', 'products', 'other'] as const;

/** Country other than BA forces FOREIGN (business 16.1, AC-16.1). */
export const effectiveCustomerType = (country: string, type: CustomerType): CustomerType =>
  country.toUpperCase() !== 'BA' ? 'FOREIGN' : type === 'FOREIGN' ? 'DOMESTIC_COMPANY' : type;

/**
 * JIB: 13 digits. The business spec also asks for a checksum but does not define the algorithm
 * (business 91); add it here, once an accountant confirms it, so web and api validate alike.
 */
export const isValidJib = (value: string): boolean => /^\d{13}$/.test(value);

const text = (max: number) => z.string().trim().max(max).optional();

/** Empty string and undefined both mean "not given"; the repository stores NULL. */
export const CustomerFieldsSchema = z.object({
  name: z.string().trim().min(1, msg('customer_form.err_name')).max(200),
  type: z.enum(CUSTOMER_TYPES),
  country: z.string().trim().length(2, msg('common.required')),
  tax_id: text(40),
  pdv_number: text(12),
  email: text(200),
  phone: text(40),
  address: text(200),
  city: text(100),
  postal_code: text(20),
  default_currency: CurrencySchema.optional(),
  document_language: z.enum(['ba', 'en']).optional(),
  number_format: z.enum(['BA', 'EN']).optional(),
  payment_terms_days: z.number().int().min(0).max(365).optional(),
  default_income_column: z.enum(INCOME_COLUMNS).optional(),
  notes: text(2000),
});

type CustomerFields = z.infer<typeof CustomerFieldsSchema>;

function refineCustomer(v: CustomerFields, ctx: z.RefinementCtx): void {
  const type = effectiveCustomerType(v.country, v.type);
  const need = (field: 'tax_id' | 'address' | 'city') => {
    if (!v[field]) ctx.addIssue({ code: 'custom', path: [field], ...msg('common.required') });
  };
  if (type === 'DOMESTIC_COMPANY') {
    need('tax_id');
    if (v.tax_id && !isValidJib(v.tax_id)) ctx.addIssue({ code: 'custom', path: ['tax_id'], ...msg('customer_form.err_jib') });
  }
  if (type !== 'DOMESTIC_PERSON') {
    need('address');
    need('city');
  }
  if (v.pdv_number && !/^\d{12}$/.test(v.pdv_number)) ctx.addIssue({ code: 'custom', path: ['pdv_number'], ...msg('customer_form.err_pdv') });
  if (v.email && !z.email().safeParse(v.email).success) ctx.addIssue({ code: 'custom', path: ['email'], ...msg('customer_form.err_email') });
}

export const CustomerInputSchema = CustomerFieldsSchema.superRefine(refineCustomer);
export type CustomerInput = z.infer<typeof CustomerInputSchema>;

/** Form schema: the same rules, shared by web and api. */
export const CustomerFormSchema = CustomerInputSchema;
export type CustomerForm = CustomerInput;

/** Fields that make a customer "Nepotpun" for its type (business 16.2). */
export function missingCustomerFields(c: {
  country: string;
  type: CustomerType;
  tax_id: string | null;
  address: string | null;
  city: string | null;
}): string[] {
  const type = effectiveCustomerType(c.country, c.type);
  const missing: string[] = [];
  if (type === 'DOMESTIC_COMPANY' && !c.tax_id) missing.push('tax_id');
  if (type !== 'DOMESTIC_PERSON') {
    if (!c.address) missing.push('address');
    if (!c.city) missing.push('city');
  }
  return missing;
}

export const CustomerRowSchema = z.object({
  id: IdSchema,
  name: z.string(),
  type: z.enum(CUSTOMER_TYPES),
  country: z.string(),
  tax_id: z.string().nullable(),
  pdv_number: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  postal_code: z.string().nullable(),
  default_currency: CurrencySchema.nullable(),
  document_language: z.enum(['ba', 'en']),
  number_format: z.enum(['BA', 'EN']),
  payment_terms_days: z.number().int().nullable(),
  default_income_column: z.enum(INCOME_COLUMNS).nullable(),
  notes: z.string().nullable(),
  archived: z.boolean(),
  missing: z.array(z.string()),
  /** Derived from invoices; zero until the invoices slice exists. */
  invoices_count: z.number().int(),
  open_amount: MoneyStringSchema,
  last_invoice_at: z.string().nullable(),
  version: z.number().int(),
});
export type CustomerRow = z.infer<typeof CustomerRowSchema>;

/** Allowlist for sort and filter; the web list definition declares the same keys. */
export const CUSTOMER_LIST_FIELDS = {
  name: { type: 'text', sortable: true, filterable: true },
  type: { type: 'enum', sortable: true, filterable: true },
  tax_id: { type: 'text', filterable: true },
  city: { type: 'text', sortable: true, filterable: true },
  country: { type: 'text', sortable: true, filterable: true },
  email: { type: 'text', filterable: true },
  archived: { type: 'boolean', filterable: true },
  invoices_count: { type: 'number', sortable: true, filterable: true },
  open_amount: { type: 'money', sortable: true, filterable: true },
  last_invoice_at: { type: 'date', sortable: true, filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

const CustomerParamsSchema = SpParamsSchema.extend({ id: IdSchema });
const OkSchema = z.object({ ok: z.literal(true) });

export const CustomerCreateSchema = CustomerFieldsSchema.extend({ allow_duplicate: z.boolean().optional() }).superRefine(refineCustomer);
export const CustomerUpdateSchema = CustomerFieldsSchema.extend({ expected_version: z.number().int().min(1), allow_duplicate: z.boolean().optional() }).superRefine(refineCustomer);
export const CustomerVersionSchema = z.object({ expected_version: z.number().int().min(1) });

const ListOutput = listOutputSchema(CustomerRowSchema);

export const customersList = defineOperation({
  name: 'customers.list', method: 'POST', path: '/sp/:spId/customers/query', scope: 'sp', permission: 'customers:read',
  params: SpParamsSchema, body: ListInputSchema, output: ListOutput, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const customersGet = defineOperation({
  name: 'customers.get', method: 'GET', path: '/sp/:spId/customers/:id', scope: 'sp', permission: 'customers:read',
  params: CustomerParamsSchema, output: CustomerRowSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const customersCreate = defineOperation({
  name: 'customers.create', method: 'POST', path: '/sp/:spId/customers', scope: 'sp', permission: 'customers:write',
  params: SpParamsSchema, body: CustomerCreateSchema, output: CustomerRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'CUSTOMER_DUPLICATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['customer.created'],
});
export const customersUpdate = defineOperation({
  name: 'customers.update', method: 'PUT', path: '/sp/:spId/customers/:id', scope: 'sp', permission: 'customers:write',
  params: CustomerParamsSchema, body: CustomerUpdateSchema, output: CustomerRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'CUSTOMER_DUPLICATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['customer.updated'],
});
export const customersArchive = defineOperation({
  name: 'customers.archive', method: 'POST', path: '/sp/:spId/customers/:id/archive', scope: 'sp', permission: 'customers:write',
  params: CustomerParamsSchema, body: CustomerVersionSchema, output: CustomerRowSchema, read: false,
  errors: ['VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['customer.archived'],
});
export const customersUnarchive = defineOperation({
  name: 'customers.unarchive', method: 'POST', path: '/sp/:spId/customers/:id/unarchive', scope: 'sp', permission: 'customers:write',
  params: CustomerParamsSchema, body: CustomerVersionSchema, output: CustomerRowSchema, read: false,
  errors: ['VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['customer.unarchived'],
});
/** R-16.1: only a customer without invoices; otherwise archive. */
export const customersDelete = defineOperation({
  name: 'customers.delete', method: 'DELETE', path: '/sp/:spId/customers/:id', scope: 'sp', permission: 'customers:delete',
  params: CustomerParamsSchema, output: OkSchema, read: false,
  errors: ['CUSTOMER_HAS_INVOICES', 'NOT_FOUND', 'FORBIDDEN'], events: ['customer.deleted'],
});
