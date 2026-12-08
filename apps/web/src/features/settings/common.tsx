import { ApiError } from '@sp/api-client';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Tabs, TabsContent, TabsList, TabsTrigger, toast } from '@sp/ui';
import type { ReactNode } from 'react';
import { errorText } from '@/shared/error-text';

/** Page chrome shared by the settings pages: a title and URL-driven tabs (`?tab=`). */
export type TabDef = { key: string; label: MessageKey; content: ReactNode };

export function TabbedPage({ title, description, tabs, tab, onTab }: { title: MessageKey; description?: MessageKey; tabs: TabDef[]; tab: string | undefined; onTab: (tab: string) => void }) {
  const t = useT();
  const current = tabs.some((x) => x.key === tab) ? tab! : tabs[0]!.key;
  // The shell's `main` does not scroll, so the page is its own scroll container.
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-5 md:px-6">
        <header>
          <h1 className="text-[18px] font-semibold">{t(title)}</h1>
          {description ? <p className="text-[13px] text-fg-muted">{t(description)}</p> : null}
        </header>
        <Tabs value={current} onValueChange={onTab} className="flex flex-col gap-4">
          <TabsList>{tabs.map((x) => <TabsTrigger key={x.key} value={x.key}>{t(x.label)}</TabsTrigger>)}</TabsList>
          {tabs.map((x) => <TabsContent key={x.key} value={x.key} className="flex flex-col gap-4">{x.content}</TabsContent>)}
        </Tabs>
      </div>
    </div>
  );
}

/** One page of the firm settings: the same column as `TabbedPage`, without tabs (the second-level menu picks the page). */
export function SettingsSection({ title, description, children }: { title: MessageKey; description?: MessageKey; children: ReactNode }) {
  const t = useT();
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-5 md:px-6">
      <header>
        <h1 className="text-[18px] font-semibold">{t(title)}</h1>
        {description ? <p className="text-[13px] text-fg-muted">{t(description)}</p> : null}
      </header>
      {children}
    </div>
  );
}

export function Card({ title, hint, children, actions }: { title?: ReactNode; hint?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface">
      {title || actions ? (
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div>
            <h2 className="text-[14px] font-semibold">{title}</h2>
            {hint ? <p className="text-[12.5px] text-fg-muted">{hint}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      <div className="flex flex-col gap-4 px-5 py-4">{children}</div>
    </section>
  );
}

export const messageOf = (e: unknown): MessageKey => (e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL');

/** A mutation error handler: toast the translated error. */
export function useErrorToast() {
  const t = useT();
  return (e: unknown) => { toast.error(errorText(t, e)); };
}

/** Form errors from zod carry message keys. */
export const fieldError = (t: (k: MessageKey) => string, message: string | undefined) => (message ? t(/\s/.test(message) ? 'common.required' : (message as MessageKey)) : undefined);

export const trimOrNull = (v: string | undefined | null) => (v && v.trim() ? v.trim() : null);

/** Download a Blob or text as a file in the browser. */
export function downloadFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** What a number pattern produces for the first document of the year, e.g. `{N}/{YYYY}` with width 3 → `001/2026`. */
export function numberExample(pattern: string, width: number, year = new Date().getFullYear()): string {
  const w = Number.isFinite(width) ? Math.min(Math.max(Math.trunc(width), 1), 9) : 1;
  return pattern.replace(/\{N\}/g, '1'.padStart(w, '0')).replace(/\{YYYY\}/g, String(year)).replace(/\{YY\}/g, String(year).slice(-2));
}
