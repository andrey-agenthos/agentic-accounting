import type { LucideIcon } from 'lucide-react';
import { cn } from '../cn';
import type { StatusTone } from './status';

/*
 * A small rounded tile holding one icon, tinted by a status tone. Dashboard cards and attention rows use it so colour
 * sits on the icon, not on the whole card (tech spec 11, dashboard).
 */

const CHIP: Record<StatusTone, string> = {
  neutral: 'bg-st-neutral-bg text-st-neutral',
  info: 'bg-st-info-bg text-st-info',
  sent: 'bg-st-sent-bg text-st-sent',
  progress: 'bg-st-progress-bg text-st-progress',
  warning: 'bg-st-warning-bg text-st-warning',
  danger: 'bg-st-danger-bg text-st-danger',
  success: 'bg-st-success-bg text-st-success',
  muted: 'bg-st-muted-bg text-st-muted',
};

export function IconChip({ icon: Icon, tone = 'neutral', size = 'md', className }: { icon: LucideIcon; tone?: StatusTone; size?: 'sm' | 'md'; className?: string }) {
  return (
    <span aria-hidden className={cn('inline-flex flex-none items-center justify-center rounded-lg', size === 'sm' ? 'size-7' : 'size-8', CHIP[tone], className)}>
      <Icon className={size === 'sm' ? 'size-3.5' : 'size-4'} />
    </span>
  );
}
