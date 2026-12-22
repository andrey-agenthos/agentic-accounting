import { Command as CommandPrimitive } from 'cmdk';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { Popover, PopoverContent, PopoverTrigger } from './overlay';
import { useFieldProps } from './form';

export function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  return <CommandPrimitive className={cn('flex flex-col overflow-hidden', className)} {...props} />;
}

export function CommandInput({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div className="flex items-center gap-2 border-b border-line px-2.5">
      <Search className="size-4 shrink-0 text-fg-faint" />
      <CommandPrimitive.Input
        className={cn('h-9 w-full bg-transparent text-[13px] outline-none placeholder:text-fg-faint', className)}
        {...props}
      />
    </div>
  );
}

export const CommandList = ({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) => (
  <CommandPrimitive.List className={cn('max-h-64 overflow-y-auto p-1', className)} {...props} />
);
export const CommandEmpty = (props: React.ComponentProps<typeof CommandPrimitive.Empty>) => (
  <CommandPrimitive.Empty className="px-3 py-6 text-center text-[13px] text-fg-muted" {...props} />
);
export const CommandGroup = ({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Group>) => (
  <CommandPrimitive.Group
    className={cn('[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-fg-faint', className)}
    {...props}
  />
);
export const CommandItem = ({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Item>) => (
  <CommandPrimitive.Item
    className={cn('flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-[13px] outline-none data-[selected=true]:bg-hover', className)}
    {...props}
  />
);

export type ComboOption = { value: string; label: string; hint?: string };

/** Searchable single/multi select built on Popover + Command (never a native datalist). */
export function Combobox({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  emptyText,
  className,
  id,
}: {
  options: readonly ComboOption[];
  value: string | undefined;
  onChange: (value: string) => void;
  placeholder: string;
  searchPlaceholder: string;
  emptyText: string;
  className?: string;
  id?: string;
}) {
  // Inside a Field (usually through a react-hook-form Controller) the trigger takes the label's id and description.
  const control = useFieldProps<{ id?: string | undefined; 'aria-invalid'?: boolean; 'aria-describedby'?: string | undefined }>({ id });
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);
  return (
    // Modal: inside a dialog the page's scroll lock would otherwise swallow the wheel over the list.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={control.id}
          aria-invalid={control['aria-invalid'] ? true : undefined}
          aria-describedby={control['aria-describedby']}
          type="button"
          className={cn(
            'inline-flex h-9 w-full items-center justify-between gap-2 rounded-md border border-line-strong bg-surface px-3 text-left text-[14px] focus-visible:border-accent aria-[invalid=true]:border-danger',
            !selected && 'text-fg-faint',
            className,
          )}
        >
          <span className="truncate">{selected?.label ?? placeholder}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-fg-faint" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{emptyText}</CommandEmpty>
            {options.map((o) => (
              <CommandItem
                key={o.value}
                value={`${o.label} ${o.hint ?? ''}`}
                // "Njemacka" finds "Njemačka".
                keywords={[o.label.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')]}
                onSelect={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
              >
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.hint ? <span className="font-figures text-[12px] text-fg-faint">{o.hint}</span> : null}
                {o.value === value ? <Check className="size-4 text-accent" /> : null}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export type { ReactNode };
