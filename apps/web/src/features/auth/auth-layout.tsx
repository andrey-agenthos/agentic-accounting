import type { ReactNode } from 'react';
import { useT } from '@sp/messages/react';
import appPreview from '@/assets/app-preview.png';
import { TabulaLogo } from '@/app/logo';

/** The split screen of every signed-out page: the logo and the form on the left, the marketing panel (desktop only) on the right. */
export function AuthLayout({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <main className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(420px,38%)_1fr]">
      <section className="flex min-w-0 flex-col p-6 sm:p-10">
        <TabulaLogo className="h-8 w-auto self-start text-fg" label={t('app.name')} />
        <div className="flex flex-1 items-center justify-center py-8">{children}</div>
      </section>

      {/* Marketing panel: desktop only. The screenshot is tilted in 3D and bleeds off the bottom-right edge. */}
      <aside aria-hidden="true" className="relative hidden overflow-hidden bg-chrome text-chrome-fg lg:block">
        <div className="absolute -left-1/4 -top-1/3 h-[140%] w-3/4 -rotate-[24deg] bg-white/[0.04]" />
        <div className="absolute -right-1/4 top-0 h-full w-1/2 rotate-[24deg] bg-accent/20" />
        <div className="absolute left-1/3 top-1/3 size-[480px] rounded-full bg-accent/30 blur-[140px]" />
        <div className="relative z-10 max-w-xl px-14 pt-24">
          <h2 className="text-[44px] font-semibold leading-[1.1] tracking-tight">{t('login.hero_title')}</h2>
          <p className="mt-5 max-w-md text-[16px] leading-relaxed text-chrome-fg/70">{t('login.hero_text')}</p>
        </div>
        <div className="absolute left-14 top-[58%] w-[115%] xl:top-[42%] [perspective:2200px]">
          <img
            src={appPreview}
            alt=""
            draggable={false}
            className="w-full rounded-xl border border-white/10 shadow-[0_50px_100px_-20px_rgb(0_0_0/0.7),0_0_0_1px_rgb(255_255_255/0.04)] [transform-origin:0%_0%] [transform:rotateX(52deg)_rotateY(0deg)_rotateZ(-26deg)_scale(0.9)]"
          />
        </div>
      </aside>
    </main>
  );
}
