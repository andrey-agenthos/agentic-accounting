import { AlertCircle, Check, Clock } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { useIsMobile } from '../use-media-query';
import { Tooltip } from './overlay';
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
  /** Position in the sequence (1-4), shown before the label. */
  index?: number;
  /** The state line under the label: small, never wraps, in the segment's tone (business R-28.15). */
  hint?: string;
  /** One sentence about the step (R-28.16): a tooltip on hover and focus, under the grid for the tapped segment on phones. */
  description?: string;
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
 * The four steps of the month as a tracker (business R-28.5, R-28.14 to R-28.17): a heading, numbered segments in the tone and
 * icon of their state with the state in words under the label, and the count of open tasks. A segment is a button; `onSelect`
 * scrolls to its tasks. Each step explains itself in one sentence: a tooltip on hover and focus, and on phones (no hover) the
 * tapped segment's sentence under the grid. The primitive holds no text of its own.
 */
export function MonthSteps<K extends string = string>({ steps, onSelect, label, heading, className }: {
  steps: readonly MonthStepItem<K>[]; onSelect?: (key: K) => void; label: string; heading?: string; className?: string;
}) {
  const mobile = useIsMobile();
  const [tapped, setTapped] = useState<K | null>(null);
  const shown = mobile ? steps.find((s) => s.key === tapped)?.description : undefined;
  return (
    <div className={className}>
      {heading ? <div className="mb-1 text-[11.5px] font-semibold text-fg-muted">{heading}</div> : null}
      <ol aria-label={heading ?? label} className="grid grid-cols-2 gap-1 sm:grid-cols-4">
        {steps.map((s) => {
          const name = typeof s.label === 'string' ? s.label : s.key;
          const words = s.hint ?? s.stateLabel;
          const button = (
            <button
              type="button"
              data-state={s.state}
              data-step={s.key}
              title={s.description || s.hint ? undefined : s.stateLabel}
              aria-label={`${s.index ? `${s.index} ` : ''}${name}, ${words}${s.count ? `, ${s.count}` : ''}`}
              aria-pressed={mobile && s.description ? tapped === s.key : undefined}
              onClick={() => { setTapped(s.key); onSelect?.(s.key); }}
              className={cn('flex min-h-[2.75rem] w-full flex-col items-center justify-center rounded-md px-2 py-1 focus-visible:outline-offset-1', segment[STEP_TONE[s.state]])}
            >
              <span className="flex max-w-full items-center justify-center gap-1.5 text-[12.5px] font-medium leading-tight">
                <StateIcon state={s.state} />
                {s.index ? <span aria-hidden className="flex-none">{s.index}</span> : null}
                <span className="whitespace-nowrap">{s.label}</span>
                {s.count ? <CountBadge tone={STEP_TONE[s.state]} className="bg-surface/60">{s.count}</CountBadge> : null}
              </span>
              {s.hint ? <span aria-hidden className="max-w-full whitespace-nowrap text-[11px] leading-tight opacity-90">{s.hint}</span> : null}
            </button>
          );
          return (
            <li key={s.key} className="min-w-0">
              {s.description && !mobile ? <Tooltip content={s.description}>{button}</Tooltip> : button}
            </li>
          );
        })}
      </ol>
      {mobile ? <p aria-live="polite" data-testid="month-step-description" className={shown ? 'mt-1.5 text-[12px] text-fg-muted' : 'sr-only'}>{shown}</p> : null}
    </div>
  );
}
