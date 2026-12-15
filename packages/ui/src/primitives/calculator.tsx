import * as TabsPrimitive from '@radix-ui/react-tabs';
import type { LucideIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../cn';
import { Tabs, TabsList, TabsTrigger } from './misc';

/**
 * Calculator page building blocks (tech spec 11.10): icon tab cards, inputs on the left and a
 * dark live-results panel on the right. The panel uses the chrome palette (`dark` class), like
 * the sidebar, so figures and muted text pick their dark-theme tokens in both themes.
 */

export type CalculatorTabItem = { value: string; icon: LucideIcon; title: ReactNode; subtitle?: ReactNode; group?: string };
export type CalculatorTabGroup = { key: string; label: ReactNode };

function CalculatorTabCard({ value, icon: Icon, title, subtitle }: CalculatorTabItem) {
  return (
    <TabsPrimitive.Trigger
      value={value}
      className={cn(
        'group flex w-full items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2.5 sm:items-start sm:gap-3 sm:px-4 sm:py-3.5 text-left text-fg transition-[border-color,box-shadow]',
        'hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/25',
        'data-[state=active]:border-accent data-[state=active]:shadow-[0_0_0_3px_var(--accent-soft)]',
      )}
    >
      <span className="flex size-8 shrink-0 sm:size-10 items-center justify-center rounded-md bg-hover text-fg-muted transition-colors group-data-[state=active]:bg-accent group-data-[state=active]:text-accent-fg">
        <Icon className="size-4 sm:size-5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold leading-tight sm:text-[14px]">{title}</span>
        {subtitle ? <span className="mt-0.5 hidden text-[12px] leading-snug text-fg-muted sm:block">{subtitle}</span> : null}
      </span>
    </TabsPrimitive.Trigger>
  );
}

const gridClass = (count: number) => cn('grid w-full grid-cols-2 gap-2 sm:gap-3', count >= 4 ? 'xl:grid-cols-4' : 'lg:grid-cols-3');

/** The group switcher above the cards: which groups exist, the one shown and how to change it. */
export type CalculatorTabGroups = { items: CalculatorTabGroup[]; value: string; onValueChange: (group: string) => void };

/**
 * Rounded tab cards with an icon, a title and a one-line subtitle (hidden on phones, where the cards are a compact
 * 2-column grid); the active card gets an accent ring. With `groups`, a segmented switcher (the `TabsList` strip) sits
 * above the cards and only the cards of the selected group are shown; groups without items are left out of it.
 * The switcher is its own tab list with no panels: picking a group is the caller's cue to select that group's
 * first calculator, so the selection still lives in one place (`?tab=`).
 */
export function CalculatorTabsList({ items, groups, className }: { items: CalculatorTabItem[]; groups?: CalculatorTabGroups; className?: string }) {
  const shown = groups ? items.filter((i) => i.group === groups.value) : items;
  const cards = (
    <TabsPrimitive.List className={cn(gridClass(groups ? 4 : shown.length), className)}>
      {shown.map((item) => <CalculatorTabCard key={item.value} {...item} />)}
    </TabsPrimitive.List>
  );
  if (!groups) return cards;
  const present = groups.items.filter((g) => items.some((i) => i.group === g.key));
  return (
    <div className="flex flex-col gap-3">
      <Tabs value={groups.value} onValueChange={groups.onValueChange}>
        <TabsList>
          {present.map((g) => <TabsTrigger key={g.key} value={g.key}>{g.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {cards}
    </div>
  );
}

/** Inputs card on the left (400 px), sticky results panel on the right; stacked on phones. */
export function CalculatorLayout({ form, result, busy }: { form: ReactNode; result: ReactNode; busy?: boolean }) {
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
      <div className="flex flex-col gap-5 rounded-lg border border-line bg-surface p-5">{form}</div>
      <aside
        aria-live="polite"
        aria-busy={busy || undefined}
        className={cn('dark rounded-lg bg-chrome p-6 text-chrome-fg transition-opacity sm:p-8 lg:sticky lg:top-5', busy && 'opacity-70')}
      >
        {result}
      </aside>
    </div>
  );
}

/** A text input for an amount, with the currency as a suffix. Larger than a form input: it is the calculator's main control. */
export function MoneyInput({ suffix, className, ...props }: ComponentProps<'input'> & { suffix: ReactNode }) {
  return (
    <div className="relative">
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className={cn(
          'h-11 w-full rounded-md border border-line-strong bg-surface pl-3 pr-12 font-figures text-[17px] tabular-nums text-fg placeholder:text-fg-faint transition-colors focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/25 aria-[invalid=true]:border-st-danger',
          className,
        )}
        {...props}
      />
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] text-fg-faint">{suffix}</span>
    </div>
  );
}

/** The panel's key figure: a label, the value at 40–56 px and an optional line under it. */
export function ResultHeadline({ label, value, sub }: { label: ReactNode; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] font-medium text-fg-muted">{label}</p>
      <div className="break-words font-figures text-[40px] font-semibold leading-none tracking-tight sm:text-[56px]">{value}</div>
      {sub ? <p className="text-[13px] text-fg-muted">{sub}</p> : null}
    </div>
  );
}

export type ResultRow = { key: string; label: ReactNode; value: ReactNode; emphasis?: boolean };

/** Label/value rows under the headline, separated by lines. */
export function ResultRows({ rows }: { rows: (ResultRow | false | null | undefined)[] }) {
  return (
    <dl className="divide-y divide-line border-t border-line">
      {rows.filter((r): r is ResultRow => !!r).map((r) => (
        <div key={r.key} className={cn('flex items-baseline justify-between gap-4 py-3 text-[14px]', r.emphasis && 'font-semibold')}>
          <dt className="text-fg-muted">{r.label}</dt>
          <dd className="text-right">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What the panel says before there is anything to show. */
export function ResultEmpty({ children }: { children: ReactNode }) {
  return <p className="text-[14px] text-fg-muted">{children}</p>;
}

/** Share of the annual limit on the dark panel: amber above 75 %, red above 90 %. `share` is 0..1. */
export function CalculatorShareBar({ share }: { share: number }) {
  const pct = Math.min(100, Math.max(0, share * 100));
  const tone = pct >= 90 ? 'bg-st-danger' : pct >= 75 ? 'bg-st-warning' : 'bg-accent';
  return (
    <div className="h-3 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn('h-full rounded-full transition-[width]', tone)} style={{ width: `${pct}%` }} />
    </div>
  );
}
