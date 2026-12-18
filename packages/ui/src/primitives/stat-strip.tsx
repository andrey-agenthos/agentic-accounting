import { AlertCircle, AlertTriangle, CheckCircle2, Info, type LucideIcon } from 'lucide-react';
import { Children, type ReactNode } from 'react';
import { cn } from '../cn';
import type { StatusTone } from './status';

/*
 * The figures strip of a list page (tech spec 11.2): ONE bordered card whose figure cells are split by hairlines,
 * an optional breakdown cell, and footer rows (notes, a month band). Pages compose `StatStrip` from `StatTile`,
 * `StatBreakdown`, `StatNote` and `StatBand`; they never lay out figures themselves.
 */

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

const SOFT: Record<StatusTone, string> = {
  neutral: 'bg-subtle',
  info: 'bg-st-info-bg',
  sent: 'bg-st-sent-bg',
  progress: 'bg-st-progress-bg',
  warning: 'bg-st-warning-bg',
  danger: 'bg-st-danger-bg',
  success: 'bg-st-success-bg',
  muted: 'bg-subtle',
};

export function StatStrip({ children, footer }: { children?: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex-none bg-surface px-4 pb-3 md:px-6">
      <div className="overflow-hidden rounded-lg border border-line bg-surface">
        {Children.count(children) > 0 ? <div className="flex flex-col md:flex-row md:items-stretch">{children}</div> : null}
        {footer}
      </div>
    </div>
  );
}

/** Cells are separated by a hairline: below each on a phone, to the right of each from `md`. */
const CELL = 'min-w-0 border-b border-line last:border-b-0 md:border-b-0 md:border-r md:last:border-r-0';

export type StatTileProps = {
  tone?: StatusTone;
  label: string;
  /** The figure: a count, `<Money>`, a percentage. */
  value: ReactNode;
  /** One short line under the figure (a date, a link-like action). */
  hint?: ReactNode;
  hintTone?: StatusTone;
  /** Shows the status dot before the label; leave out for plain money figures. */
  dot?: boolean;
  /** Makes the tile a button, normally narrowing the list to what it counts. */
  onClick?: () => void;
  active?: boolean;
};

export function StatTile({ tone = 'neutral', label, value, hint, hintTone = 'neutral', dot = true, onClick, active }: StatTileProps) {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-[12px] text-fg-muted">
        {dot ? <span className={cn('size-2 flex-none rounded-full', FILL[tone])} aria-hidden /> : null}
        <span className="min-w-0 truncate">{label}</span>
      </span>
      <span className="mt-1 block font-figures text-[24px] font-semibold leading-tight tracking-tight">{value}</span>
      {hint ? <span className={cn('mt-0.5 block text-[12px] leading-snug', TEXT[hintTone])}>{hint}</span> : null}
    </>
  );
  const base = cn(CELL, 'block flex-1 px-5 py-3.5 text-left md:min-w-[150px]', active && 'shadow-[inset_0_-2px_0_var(--accent)]');
  if (!onClick) return <div className={base}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active ?? false}
      className={cn(base, 'transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent')}
    >
      {body}
    </button>
  );
}

/** A wide cell with a small label above free content. */
function StatCell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={cn(CELL, 'flex flex-[2] flex-col justify-center gap-2 px-5 py-3.5 md:basis-[320px]')}>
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

/**
 * Proportional bar plus legend; each legend entry is a button when it has `onClick`.
 * `inline` renders it as a footer row of the strip instead of a cell (label, bar and legend on one line), for a strip
 * whose figure cells already fill the width.
 */
export function StatBreakdown({ label, segments, inline }: { label: string; segments: readonly StatSegment[]; inline?: boolean }) {
  const shown = segments.filter((s) => s.value > 0);
  const bar = (
    <div className={cn('flex h-2 gap-0.5 overflow-hidden rounded-full', inline && 'w-full md:w-48 md:flex-none')} role="img" aria-label={label}>
      {shown.map((s) => (
        <div key={s.key} className={FILL[s.tone]} style={{ flexGrow: s.value, flexBasis: 0, minWidth: 4 }} />
      ))}
    </div>
  );
  if (inline) {
    return (
      <div className={cn(ROW, 'flex flex-col gap-2 md:flex-row md:items-center md:gap-4')}>
        <div className="flex-none text-[12px] text-fg-muted">{label}</div>
        {shown.length === 0 ? <div className="text-[13px] text-fg-faint">—</div> : <>{bar}<Legend segments={shown} /></>}
      </div>
    );
  }
  return (
    <StatCell label={label}>
      {shown.length === 0 ? (
        <div className="text-[13px] text-fg-faint">—</div>
      ) : (
        <>
          {bar}
          <Legend segments={shown} />
        </>
      )}
    </StatCell>
  );
}

function Legend({ segments }: { segments: readonly StatSegment[] }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-fg-muted">
      {segments.map((s) => {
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
  );
}

const ROW = 'border-t border-line px-5 py-2 first:border-t-0';

/** A full-width footer row for free content (the months of the income book). */
export function StatBand({ children }: { children: ReactNode }) {
  return <div className={cn(ROW, 'bg-subtle')}>{children}</div>;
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

/** One sentence as a footer row: what the figures mean or what to do. Warning, danger and success rows are tinted. */
export function StatNote({ tone = 'neutral', children }: { tone?: StatusTone; children: ReactNode }) {
  const Icon = NOTE_ICON[tone];
  return (
    <p className={cn(ROW, 'flex items-center gap-2 text-[12.5px]', SOFT[tone], TEXT[tone])}>
      <Icon className="size-3.5 flex-none" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
