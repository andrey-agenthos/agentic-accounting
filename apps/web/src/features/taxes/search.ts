import { validateListSearch } from '@/shared/list-search';
import type { TaxesSearch } from './taxes-page';

export const validateTaxesSearch = (raw: Record<string, unknown>): TaxesSearch => {
  const year = Number(raw['year']);
  return {
    ...validateListSearch(raw), year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : undefined,
    advances: raw['advances'] === true || raw['advances'] === 'true' ? true : undefined,
  };
};
