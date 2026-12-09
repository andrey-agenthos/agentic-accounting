import * as TabsPrimitive from '@radix-ui/react-tabs';
import type { ComponentProps, ReactNode } from 'react';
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

export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      toastOptions={{ classNames: { toast: '!rounded-md !border !border-line !bg-surface !text-fg !shadow-pop !text-[13px]' } }}
    />
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-xs border border-line-strong bg-subtle px-1 font-figures text-[11px] text-fg-muted">{children}</kbd>;
}
