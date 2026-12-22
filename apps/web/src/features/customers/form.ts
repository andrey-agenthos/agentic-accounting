import type { CustomerForm, CustomerRow, CustomerType } from '@sp/contracts';

/**
 * Type and country move together (business 16.1): a domestic type means BA, any other country means foreign. Either
 * control may be changed first. Going to "foreign" from BA empties the country, so it has to be picked.
 */
export function pairTypeAndCountry(now: { type: CustomerType; country: string }, change: { type: CustomerType } | { country: string }): { type: CustomerType; country: string } {
  if ('type' in change) {
    if (change.type !== 'FOREIGN') return { type: change.type, country: 'BA' };
    return { type: 'FOREIGN', country: now.country === 'BA' ? '' : now.country };
  }
  if (change.country !== 'BA') return { type: 'FOREIGN', country: change.country };
  return { type: now.type === 'FOREIGN' ? 'DOMESTIC_COMPANY' : now.type, country: 'BA' };
}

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
