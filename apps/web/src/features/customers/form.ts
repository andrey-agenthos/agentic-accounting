import type { CustomerForm, CustomerRow } from '@sp/contracts';

export const emptyCustomerForm = (): CustomerForm => ({
  name: '', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '', pdv_number: '', email: '', phone: '',
  address: '', city: '', postal_code: '', default_currency: 'BAM', notes: '',
});

/** Every field of the row goes into the form, so an update (PUT) never wipes what the dialog does not show. */
export const rowToForm = (r: CustomerRow): CustomerForm => ({
  name: r.name,
  type: r.type,
  country: r.country,
  tax_id: r.tax_id ?? '',
  pdv_number: r.pdv_number ?? '',
  email: r.email ?? '',
  phone: r.phone ?? '',
  address: r.address ?? '',
  city: r.city ?? '',
  postal_code: r.postal_code ?? '',
  default_currency: r.default_currency ?? undefined,
  document_language: r.document_language,
  number_format: r.number_format,
  payment_terms_days: r.payment_terms_days ?? undefined,
  default_income_column: r.default_income_column ?? undefined,
  notes: r.notes ?? '',
});
