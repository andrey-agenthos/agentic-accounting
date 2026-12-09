import {
  customersArchive, customersCreate, customersDelete, customersGet, customersList, customersUnarchive, customersUpdate,
  type CustomerForm, type CustomerRow, type ListInput, type ListOutput,
} from '@sp/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export const listCustomers = (spId: string, input: ListInput): Promise<ListOutput<CustomerRow>> =>
  api.call(customersList, { params: { spId }, body: input });
export const fetchCustomer = (spId: string, id: string): Promise<CustomerRow> => api.call(customersGet, { params: { spId, id } });
export const saveCustomer = (spId: string, form: CustomerForm, opts: { id?: string; version?: number; allowDuplicate?: boolean } = {}): Promise<CustomerRow> =>
  opts.id
    ? api.call(customersUpdate, { params: { spId, id: opts.id }, body: { ...form, expected_version: opts.version ?? 1, allow_duplicate: opts.allowDuplicate } })
    : api.call(customersCreate, { params: { spId }, body: { ...form, allow_duplicate: opts.allowDuplicate } });
export const archiveCustomer = (spId: string, c: CustomerRow) =>
  api.call(c.archived ? customersUnarchive : customersArchive, { params: { spId, id: c.id }, body: { expected_version: c.version } });
export const deleteCustomer = (spId: string, id: string) => api.call(customersDelete, { params: { spId, id } });


/** The one fetcher behind every `['sp', spId, 'customer-options']` query: a plain array, never a page (one cache key, one shape). */
export async function fetchCustomerOptions(spId: string): Promise<CustomerRow[]> {
  return (await listCustomers(spId, { first: 200, sort: [{ field: 'name', direction: 'asc' }] })).items;
}

/** Options for a customer picker; one page of up to 200 by name, shared with the customers list through the `sp` query prefix. */
export function useCustomerOptions(spId: string) {
  const { data } = useQuery({
    queryKey: ['sp', spId, 'customer-options'],
    queryFn: () => fetchCustomerOptions(spId),
    staleTime: 60_000,
  });
  return (data ?? []).filter((c) => !c.archived).map((c) => ({ value: c.id, label: c.name, hint: c.city ?? '' }));
}
