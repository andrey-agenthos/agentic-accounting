import { BCP47 } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import { Select } from '@sp/ui';
import { CalendarDays } from 'lucide-react';
import { recentMonths } from './dates';

/** "novembar 2026" for `2026-11`. */
export function useMonthLabel() {
  const { locale } = useI18n();
  return (month: string) => {
    const [y = 0, m = 1] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleString(BCP47[locale], { month: 'long', year: 'numeric', timeZone: 'UTC' });
  };
}

export function MonthSelect({ value, onChange, className, tone }: { value: string; onChange: (month: string) => void; className?: string; tone?: 'default' | 'highlight' }) {
  const label = useMonthLabel();
  const months = recentMonths();
  if (!months.includes(value)) months.push(value);
  return <Select icon={<CalendarDays />} className={className ?? 'w-48'} tone={tone} value={value} onValueChange={onChange} options={months.map((m) => ({ value: m, label: label(m) }))} />;
}
