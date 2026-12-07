import { cn } from '@sp/ui';
import type { ReactNode } from 'react';

export function DetailSection({ title, children, className }: { title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('border-b border-line px-5 py-4 last:border-b-0', className)}>
      {title ? <h3 className="mb-2.5 text-[11.5px] font-semibold uppercase tracking-wide text-fg-faint">{title}</h3> : null}
      {children}
    </section>
  );
}

export function DetailRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-[13.5px]">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}
