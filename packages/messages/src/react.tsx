import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { createT, type Locale, type TFunction } from './index';

type I18n = { locale: Locale; t: TFunction; setLocale: (l: Locale) => void };
const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ locale, setLocale, children }: { locale: Locale; setLocale: (l: Locale) => void; children: ReactNode }) {
  const value = useMemo<I18n>(() => ({ locale, setLocale, t: createT(locale) }), [locale, setLocale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('I18nProvider missing');
  return v;
}
export function useT(): TFunction {
  return useI18n().t;
}
