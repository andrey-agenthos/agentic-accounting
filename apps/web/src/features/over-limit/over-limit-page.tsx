import { useT } from '@sp/messages/react';
import type { MessageKey } from '@sp/messages';

const SECTIONS = ['works', 'stops', 'next'] as const;

/** The explanation page behind the over-limit banner (business 22.2): what keeps working, what stops, what to do. */
export function OverLimitPage() {
  const t = useT();
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 sm:px-6">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">{t('over_limit.page_title')}</h1>
          <p className="mt-1 text-[13.5px] text-fg-muted">{t('over_limit.page_intro')}</p>
        </div>
        {SECTIONS.map((s) => (
          <section key={s} className="rounded-lg border border-line bg-surface p-5">
            <h2 className="text-[14px] font-semibold">{t(`over_limit.${s}_title` as MessageKey)}</h2>
            <p className="mt-1.5 text-[13.5px] text-fg-muted">{t(`over_limit.${s}_body` as MessageKey)}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
