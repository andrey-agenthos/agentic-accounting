import { AlertCircle, AlertTriangle, CheckCircle2, Info, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn';
import type { StatusTone } from './status';

/*
 * The figures strip of a list page (tech spec 11.2): tiles with a tinted icon, an optional breakdown bar and
 * one-line notes. Pages compose `StatStrip` from `StatTile`, `StatBreakdown`, `StatPanel` and `StatNote`;
 * they never lay out figures themselves.
 */

const ICON: Record<StatusTone, string> = {
  neutral: 'bg-st-neutral-bg text-st-neutral',
  info: 'bg-st-info-bg text-st-info',
  sent: 'bg-st-sent-bg text-st-sent',
  progress: 'bg-st-progress-bg text-st-progress',
  warning: 'bg-st-warning-bg text-st-warning',
  danger: 'bg-st-danger-bg text-st-danger',
  success: 'bg-st-success-bg text-st-success',
  muted: 'bg-st-muted-bg text-st-muted',
};

const FILL: Record<StatusTone, string> = {
  neutral: 'bg-st-neutral',
  info: 'bg-st-info',
  sent: 'bg-st-sent',
  progress: 'bg-st-progress',
  warning: 'bg-st-warning',
  danger: 'bg-st-danger',
  success: 'bg-st-success',
  muted: 'bg-st-muted',
};

const TEXT: Record<StatusTone, string> = {
  neutral: 'text-fg-muted',
  info: 'text-st-info',
  sent: 'text-st-sent',
  progress: 'text-st-progress',
  warning: 'text-st-warning',
  danger: 'text-st-danger',
  success: 'text-st-success',
  muted: 'text-fg-muted',
};

export function StatStrip({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex flex-none flex-col gap-2.5 bg-surface px-4 pb-3 md:px-6">
      <div className="flex flex-wrap gap-2.5">{children}</div>
      {footer}
    </div>
  );
}

const CARD = 'rounded-lg border border-line bg-surface px-4 py-3';

export type StatTileProps = {
  icon: LucideIcon;
  tone?: StatusTone;
  label: string;
  /** The figure: a count, `<Money>`, a percentage. */
  value: ReactNode;
  /** One short line under the label (a date, a warning). */
  hint?: ReactNode;
  hintTone?: StatusTone;
  /** Makes the tile a button, normally narrowing the list to what it counts. */
  onClick?: () => void;
  active?: boolean;
};

export function StatTile({ icon: Icon, tone = 'neutral', label, value, hint, hintTone = 'neutral', onClick, active }: StatTileProps) {
  const body = (
    <>
      <span className={cn('flex size-[34px] flex-none items-center justify-center rounded-md', ICON[tone])}>
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-figures text-[22px] font-semibold leading-tight tracking-tight">{value}</span>
        <span className="mt-0.5 block text-[12px] leading-snug text-fg-muted">{label}</span>
        {hint ? <span className={cn('block text-[12px] leading-snug', TEXT[hintTone])}>{hint}</span> : null}
      </span>
    </>
  );
  const base = cn(CARD, 'flex min-w-0 flex-1 basis-[200px] items-center gap-3 text-left', active && 'border-accent-line bg-accent-soft');
  if (!onClick) return <div className={base}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active ?? false}
      className={cn(base, 'transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent', active && 'hover:bg-accent-soft')}
    >
      {body}
    </button>
  );
}

/** A wide card with a small label above free content. */
export function StatPanel({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn(CARD, 'flex min-w-0 flex-[2] basis-[320px] flex-col justify-center gap-2', className)}>
      <div className="text-[12px] text-fg-muted">{label}</div>
      {children}
    </div>
  );
}

export type StatSegment = {
  key: string;
  label: string;
  /** Weight of the segment in the bar; zero or negative segments are dropped. */
  value: number;
  /** What the legend shows after the label; defaults to `value`. */
  display?: ReactNode;
  tone: StatusTone;
  onClick?: () => void;
};

/** Proportional bar plus legend; each legend entry is a button when it has `onClick`. */
export function StatBreakdown({ label, segments, className }: { label: string; segments: readonly StatSegment[]; className?: string }) {
  const shown = segments.filter((s) => s.value > 0);
  return (
    <StatPanel label={label} className={className}>
      {shown.length === 0 ? (
        <div className="text-[13px] text-fg-faint">—</div>
      ) : (
        <>
          <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={label}>
            {shown.map((s) => (
              <div key={s.key} className={FILL[s.tone]} style={{ flexGrow: s.value, flexBasis: 0, minWidth: 4 }} />
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-fg-muted">
            {shown.map((s) => {
              const inner = (
                <>
                  <span className={cn('size-2 flex-none rounded-[2px]', FILL[s.tone])} aria-hidden />
                  <span className="truncate">{s.label}</span>
                  <span className="font-figures font-semibold text-fg">{s.display ?? s.value}</span>
                </>
              );
              return (
                <li key={s.key} className="min-w-0">
                  {s.onClick ? (
                    <button type="button" onClick={s.onClick} className="inline-flex max-w-full items-center gap-1.5 rounded-sm hover:text-fg">{inner}</button>
                  ) : (
                    <span className="inline-flex max-w-full items-center gap-1.5">{inner}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </StatPanel>
  );
}

const NOTE_ICON: Record<StatusTone, LucideIcon> = {
  neutral: Info,
  info: Info,
  sent: Info,
  progress: Info,
  muted: Info,
  warning: AlertTriangle,
  danger: AlertCircle,
  success: CheckCircle2,
};

/** One sentence under the tiles: what the figures mean or what to do about them. */
export function StatNote({ tone = 'neutral', children }: { tone?: StatusTone; children: ReactNode }) {
  const Icon = NOTE_ICON[tone];
  return (
    <p className={cn('flex items-center gap-2 px-1 text-[12.5px]', TEXT[tone])}>
      <Icon className="size-3.5 flex-none" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
