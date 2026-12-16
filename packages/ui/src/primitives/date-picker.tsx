import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import { DayPicker } from 'react-day-picker';
import { bs, enUS } from 'react-day-picker/locale';
import 'react-day-picker/style.css';
import { formatDate, isoDate } from '@sp/domain';
import { cn } from '../cn';
import { Popover, PopoverContent, PopoverTrigger } from './overlay';
import { useFieldProps } from './form';

function parse(iso: string | undefined): Date | undefined {
  if (!iso) return undefined;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d);
}

/** Calendar popover (never a native date input). Value is `YYYY-MM-DD`; shown as `dd.MM.yyyy`. */
export function DatePicker({
  value,
  onChange,
  placeholder,
  className,
  id,
  disabled,
}: {
  value: string | undefined;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
  id?: string;
  disabled?: boolean;
}) {
  // Inside a Field (usually through a react-hook-form Controller) the trigger takes the label's id and description.
  const control = useFieldProps<{ id?: string | undefined; 'aria-invalid'?: boolean; 'aria-describedby'?: string | undefined }>({ id });
  const [open, setOpen] = useState(false);
  const selected = parse(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={control.id}
          aria-invalid={control['aria-invalid'] ? true : undefined}
          aria-describedby={control['aria-describedby']}
          type="button"
          disabled={disabled}
          className={cn(
            'inline-flex h-9 w-full items-center justify-between gap-2 rounded-md border border-line-strong bg-surface px-3 text-left focus-visible:border-accent disabled:opacity-50',
            className,
          )}
        >
          <span className={cn('font-figures text-[13.5px]', !value && 'font-sans text-fg-faint')}>{value ? formatDate(value) : placeholder}</span>
          <CalendarDays className="size-4 text-fg-faint" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-2" align="start">
        <DayPicker
          mode="single"
          weekStartsOn={1}
          // The app sets <html lang> from the UI locale (`bs` or `en`); month and weekday names follow it.
          locale={typeof document !== 'undefined' && document.documentElement.lang === 'bs' ? bs : enUS}
          selected={selected}
          defaultMonth={selected}
          onSelect={(d) => {
            if (d) {
              onChange(isoDate(d));
              setOpen(false);
            }
          }}
          style={{ ['--rdp-accent-color' as string]: 'var(--accent)', ['--rdp-accent-background-color' as string]: 'var(--accent-soft)' }}
        />
      </PopoverContent>
    </Popover>
  );
}
