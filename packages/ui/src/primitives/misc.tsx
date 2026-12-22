import * as TabsPrimitive from '@radix-ui/react-tabs';
import { ChevronRight } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Toaster as Sonner } from 'sonner';
import { cn } from '../cn';

export { toast } from 'sonner';
export const Tabs = TabsPrimitive.Root;

/** Segmented strip: a soft gray track as wide as its content; the selected tab is a white, lightly lifted tab. */
export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        'no-scrollbar flex w-fit max-w-full gap-1 overflow-x-auto rounded-[10px] bg-[color-mix(in_srgb,var(--line)_40%,var(--subtle))] p-1',
        className,
      )}
      {...props}
    />
  );
}
export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'relative inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-4 text-[13px] font-medium text-fg-muted transition-colors hover:text-fg data-[state=active]:bg-surface data-[state=active]:text-fg data-[state=active]:shadow-[0_1px_2px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.04)]',
        className,
      )}
      {...props}
    />
  );
}
export const TabsContent = TabsPrimitive.Content;

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-sm bg-line', className)} />;
}

/** Inverted like `Tooltip`: dark on the light theme, light on the dark theme. */
export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      toastOptions={{ classNames: { toast: '!rounded-md !border !border-transparent !bg-fg !text-bg !shadow-pop !text-[13px]', description: '!text-inherit opacity-80', actionButton: '!rounded-sm !bg-accent !text-accent-fg !text-[12px] !font-medium' } }}
    />
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-xs border border-line-strong bg-subtle px-1 font-figures text-[11px] text-fg-muted">{children}</kbd>;
}

/** A section whose body is folded until asked for: chevron + title row, the body below. Local state only (it is not a tab, drawer or dialog). */
export function Disclosure({ title, aside, defaultOpen = false, children, className }: { title: ReactNode; aside?: ReactNode; defaultOpen?: boolean; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={className}>
      <button
        type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 text-left text-[13.5px] text-fg-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        <ChevronRight className={cn('size-4 flex-none transition-transform', open && 'rotate-90')} aria-hidden />
        <span className="min-w-0 flex-1">{title}</span>
        {aside ? <span className="flex-none text-[12px] text-fg-faint">{aside}</span> : null}
      </button>
      {open ? <div className="pt-3">{children}</div> : null}
    </div>
  );
}
