import { cn } from '@sp/ui';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** With `icon` the header is a tinted icon chip + title and the content sits behind a vertical rail (11.8). */
export function DetailSection({ title, icon: Icon, children, className }: { title?: ReactNode; icon?: LucideIcon; children: ReactNode; className?: string }) {
  if (Icon && title) {
    return (
      <section className={cn('border-b border-line px-5 pb-3 pt-4 last:border-b-0', className)}>
        <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-fg">
          <span className="grid size-6 place-items-center rounded-md bg-accent-soft text-accent"><Icon className="size-4" aria-hidden /></span>
          {title}
        </h3>
        <div className="ml-8 border-l-2 border-line pl-3.5">{children}</div>
      </section>
    );
  }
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
