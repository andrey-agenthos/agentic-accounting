import { useI18n } from '@sp/messages/react';
import { Combobox } from '@sp/ui';
import { useMemo } from 'react';
import { countryOptions } from './countries';

/** The searchable country list (business 16.1): picks by name, stores the ISO code. */
export function CountryCombobox({ value, onChange }: { value: string | undefined; onChange: (code: string) => void }) {
  const { locale, t } = useI18n();
  const options = useMemo(() => countryOptions(t, locale, value), [t, locale, value]);
  return <Combobox options={options} value={value} onChange={onChange} placeholder={t('customer_form.country_ph')} searchPlaceholder={t('common.search')} emptyText={t('filter.no_values')} />;
}
