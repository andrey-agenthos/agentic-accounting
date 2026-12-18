import type { ReactNode } from 'react';
import { useT } from '@sp/messages/react';
import { Sparkles } from 'lucide-react';
import { TabulaLogo } from '@/app/logo';
import { WorkerFlow } from './worker-flow';

/** The split screen of every signed-out page: the logo and the form on the left, the marketing panel (desktop only) on the right. */
/** The website hero's badge: an amber "AI" chip and who TABULA is for. `dark` for the marketing panel, `light` above a form. */
export function AiBadge({ tone, className = '' }: { tone: 'dark' | 'light'; className?: string }) {
  const t = useT();
  const text = tone === 'dark' ? 'text-chrome-fg/90' : 'text-fg';
  return (
    <div
      className={`inline-flex items-center gap-2.5 rounded-full border border-[#F2A541]/50 bg-[#F2A541]/10 py-1 pl-1 pr-3.5 text-[13px] font-medium ${text} ${className}`}
    >
      <span className="inline-flex items-center gap-1 rounded-full bg-[#F2A541] px-2 py-0.5 text-[12px] font-bold tracking-wider text-[#14151a]">
        <Sparkles className="size-3.5" aria-hidden />
        {t('login.hero_badge_ai')}
      </span>
      {t('login.hero_badge')}
    </div>
  );
}

export function AuthLayout({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    // The body never scrolls (the app shell scrolls inside), so the signed-out pages scroll here.
    <main className="grid h-dvh overflow-y-auto bg-surface lg:grid-cols-[minmax(420px,38%)_1fr]">
      <section className="flex min-w-0 flex-col p-6 sm:p-10">
        <TabulaLogo className="h-8 w-auto self-start text-fg" label={t('app.name')} />
        <div className="flex flex-1 items-center justify-center py-8">{children}</div>
      </section>

      {/* Marketing panel: desktop only. The message and the picture of the proposal cover. */}
      <aside
        aria-hidden="true"
        className="relative hidden flex-col justify-center overflow-hidden bg-chrome px-10 py-16 text-chrome-fg lg:flex xl:px-16"
      >
        <div className="mx-auto w-full max-w-3xl">
          <AiBadge tone="dark" className="mb-6" />
          <h2 className="text-[40px] font-semibold leading-[1.1] tracking-tight xl:text-[48px]">
            {t('login.hero_title')}
            <br />
            <span className="text-[#F2A541]">{t('login.hero_title_accent')}</span>
          </h2>
          <p className="mt-5 max-w-xl text-[16px] leading-relaxed text-chrome-fg/70">
            {t('login.hero_text')}
          </p>
          <WorkerFlow className="mt-14 block h-auto w-full" />
        </div>
      </aside>
    </main>
  );
}
