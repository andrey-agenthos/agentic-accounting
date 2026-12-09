import { LOCALES, type Locale } from '@sp/messages';
import { I18nProvider } from '@sp/messages/react';
import { TooltipProvider, Toaster } from '@sp/ui';
import { QueryClientProvider } from '@tanstack/react-query';
import { useCallback, useState, type ReactNode } from 'react';
import { queryClient } from './query-client';

const LOCALE_KEY = 'sp.locale';
const HTML_LANG: Record<Locale, string> = { ba: 'bs', sr: 'sr-Latn', en: 'en' };
const readLocale = (): Locale => {
  try {
    const saved = window.localStorage.getItem(LOCALE_KEY);
    return LOCALES.find((l) => l === saved) ?? 'ba';
  } catch {
    return 'ba';
  }
};

export function Providers({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readLocale);
  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try {
      window.localStorage.setItem(LOCALE_KEY, l);
    } catch {
      /* ignore */
    }
    document.documentElement.lang = HTML_LANG[l];
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider locale={locale} setLocale={setLocale}>
        <TooltipProvider delayDuration={300}>
          {children}
          <Toaster />
        </TooltipProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
