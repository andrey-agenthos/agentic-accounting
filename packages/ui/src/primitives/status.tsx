import { AlertCircle, Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './overlay';

/** One status colour system for the whole app (business spec 21.3). */
export type StatusTone = 'neutral' | 'info' | 'sent' | 'progress' | 'warning' | 'danger' | 'success' | 'muted';

const tones: Record<StatusTone, string> = {
  neutral: 'bg-st-neutral-bg text-st-neutral',
  info: 'bg-st-info-bg text-st-info',
  sent: 'bg-st-sent-bg text-st-sent',
  progress: 'bg-st-progress-bg text-st-progress',
  warning: 'bg-st-warning-bg text-st-warning',
  danger: 'bg-st-danger-bg text-st-danger',
  success: 'bg-st-success-bg text-st-success',
  muted: 'bg-st-muted-bg text-st-muted',
};

/** Status is never colour alone: dot + text, plus an icon for danger and success. */
export function StatusBadge({ tone, children, className, caret }: { tone: StatusTone; children: ReactNode; className?: string; caret?: boolean }) {
  return (
    <span className={cn('inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[12px] font-medium', tones[tone], className)}>
      {tone === 'danger' ? (
        <AlertCircle className="size-3" strokeWidth={2.5} />
      ) : tone === 'success' ? (
        <Check className="size-3" strokeWidth={3} />
      ) : (
        <span className="size-1.5 rounded-full bg-current" aria-hidden />
      )}
      {children}
      {caret ? <ChevronDown className="-mr-0.5 size-3 opacity-60" /> : null}
    </span>
  );
}

export type StatusOption = { value: string; label: string; tone: StatusTone };

/** Status dropdown: trigger is the pill of the current status, items are pills in their own colours (business 17.1.3). */
export function StatusSelect({
  value,
  options,
  onChange,
  disabled,
}: {
  value: string;
  options: readonly StatusOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const current = options.find((o) => o.value === value);
  if (!current) return null;
  if (disabled) return <StatusBadge tone={current.tone}>{current.label}</StatusBadge>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="rounded-full focus-visible:outline-offset-1" onClick={(e) => e.stopPropagation()}>
          <StatusBadge tone={current.tone} caret>
            {current.label}
          </StatusBadge>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
        {options.map((o) => (
          <DropdownMenuItem key={o.value} onSelect={() => onChange(o.value)}>
            <StatusBadge tone={o.tone}>{o.label}</StatusBadge>
            {o.value === value ? <Check className="ml-auto size-3.5 !text-accent" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A count in the status colours, e.g. on a tab: how many items wait in that group. */
export function CountBadge({ tone = 'neutral', children, className }: { tone?: StatusTone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-[18px] min-w-[18px] flex-none items-center justify-center rounded-full px-1.5 font-figures text-[11px] font-semibold tabular-nums', tones[tone], className)}>
      {children}
    </span>
  );
}
