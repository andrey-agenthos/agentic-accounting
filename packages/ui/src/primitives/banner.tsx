import { AlertCircle, AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn';

const tones = {
  danger: 'border-st-danger/30 bg-st-danger-bg text-st-danger',
  warning: 'border-st-warning/30 bg-st-warning-bg text-st-warning',
} as const;

/** A full-width notice above a screen's content (UI conventions 11.11). Icon + text, never colour alone; `action` is a link. */
export function Banner({ tone, children, action, className }: { tone: keyof typeof tones; children: ReactNode; action?: ReactNode; className?: string }) {
  const Icon = tone === 'danger' ? AlertCircle : AlertTriangle;
  return (
    <div role="alert" className={cn('flex flex-none flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5 text-[13px] font-medium', tones[tone], className)}>
      <Icon className="size-4 flex-none" strokeWidth={2.25} aria-hidden />
      <span className="min-w-0 flex-1 basis-[16rem]">{children}</span>
      {action ? <span className="flex-none underline underline-offset-2">{action}</span> : null}
    </div>
  );
}
