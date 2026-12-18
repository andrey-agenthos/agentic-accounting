import { AlertCircle, Check, Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn';
import { CountBadge, type StatusTone } from './status';

/** The state of one step of an entrepreneur's month (business 28.4): whose move it is, and whether it is late. */
export type MonthStepState = 'done' | 'yours' | 'late' | 'waiting' | 'not_yet';

/** One tone per state, everywhere (tech 11.7): amber = yours, in time; red = late or failed only; violet = someone else; grey = not yet. */
export const STEP_TONE: Record<MonthStepState, StatusTone> = { done: 'success', yours: 'warning', late: 'danger', waiting: 'sent', not_yet: 'muted' };

const segment: Record<StatusTone, string> = {
  neutral: 'bg-st-neutral-bg text-st-neutral',
  info: 'bg-st-info-bg text-st-info',
  sent: 'bg-st-sent-bg text-st-sent',
  progress: 'bg-st-progress-bg text-st-progress',
  warning: 'bg-st-warning-bg text-st-warning',
  danger: 'bg-st-danger-bg text-st-danger',
  success: 'bg-st-success-bg text-st-success',
  muted: 'bg-st-muted-bg text-st-muted',
};

export type MonthStepItem<K extends string = string> = {
  key: K;
  label: ReactNode;
  state: MonthStepState;
  /** The state in words, for the tooltip and assistive text: colour alone never carries a state. */
  stateLabel: string;
  /** Open tasks of the step; shown when above zero. */
  count?: number;
};

/** The icon of a state: check (done), alert (late), clock (waiting), dot (yours), nothing (not yet). */
function StateIcon({ state }: { state: MonthStepState }) {
  if (state === 'done') return <Check className="size-3 flex-none" strokeWidth={3} aria-hidden />;
  if (state === 'late') return <AlertCircle className="size-3 flex-none" strokeWidth={2.5} aria-hidden />;
  if (state === 'waiting') return <Clock className="size-3 flex-none" strokeWidth={2.5} aria-hidden />;
  if (state === 'yours') return <span className="size-1.5 flex-none rounded-full bg-current" aria-hidden />;
  return null;
}

/**
 * The four steps of the month as a tracker (business R-28.5): labelled segments in the tone and icon of their state, with the
 * count of open tasks. A segment is a button; `onSelect` scrolls to its tasks. Labels stay on phones, the segments wrap two by two.
 * It is the only way to show the month's steps; the single pill (`StatusBadge`) is for table cells and cards.
 */
export function MonthSteps<K extends string = string>({ steps, onSelect, label, className }: {
  steps: readonly MonthStepItem<K>[]; onSelect?: (key: K) => void; label: string; className?: string;
}) {
  return (
    <ol aria-label={label} className={cn('grid grid-cols-2 gap-1 sm:grid-cols-4', className)}>
      {steps.map((s) => (
        <li key={s.key} className="min-w-0">
          <button
            type="button"
            title={s.stateLabel}
            data-state={s.state}
            aria-label={`${typeof s.label === 'string' ? s.label : s.key}: ${s.stateLabel}${s.count ? ` (${s.count})` : ''}`}
            onClick={() => onSelect?.(s.key)}
            className={cn('flex h-8 w-full items-center justify-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium focus-visible:outline-offset-1', segment[STEP_TONE[s.state]])}
          >
            <StateIcon state={s.state} />
            <span className="truncate">{s.label}</span>
            {s.count ? <CountBadge tone={STEP_TONE[s.state]} className="bg-surface/60">{s.count}</CountBadge> : null}
          </button>
        </li>
      ))}
    </ol>
  );
}
