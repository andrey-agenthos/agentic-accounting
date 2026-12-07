import { isSystemCategory, type CategoryColor, type ExpenseCategory, type SystemCategory } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import type { StatusTone } from '@sp/ui';

export const SYSTEM_CATEGORY_KEYS: Record<SystemCategory, MessageKey> = {
  SYS_TAXES: 'expense_category.sys_taxes',
  SYS_FEES_PUBLIC: 'expense_category.sys_fees_public',
  SYS_BANK: 'expense_category.sys_bank',
  SYS_ACCOUNTING: 'expense_category.sys_accounting',
};

/** The palette of categories mapped onto the design system's status tones (no ad-hoc colors). */
export const COLOR_TONE: Record<CategoryColor, StatusTone> = {
  slate: 'muted', red: 'danger', orange: 'warning', amber: 'warning', green: 'success', teal: 'progress', blue: 'info', violet: 'sent', pink: 'danger',
};
export const TONE_BAR: Record<StatusTone, string> = {
  neutral: 'bg-st-neutral', info: 'bg-st-info', sent: 'bg-st-sent', progress: 'bg-st-progress', warning: 'bg-st-warning', danger: 'bg-st-danger', success: 'bg-st-success', muted: 'bg-st-muted',
};

export type CategoryView = { id: string | null; name: string; tone: StatusTone };

/** Resolves a category id (uuid, system code or null) to its display name and tone in the current language. */
export function useCategoryView(categories: readonly ExpenseCategory[] | undefined): (id: string | null) => CategoryView {
  const { t, locale } = useI18n();
  return (id) => {
    if (!id) return { id: null, name: t('expenses.uncategorized'), tone: 'neutral' };
    if (isSystemCategory(id)) return { id, name: t(SYSTEM_CATEGORY_KEYS[id]), tone: 'muted' };
    const c = categories?.find((x) => x.id === id);
    return c ? { id, name: locale === 'ba' ? c.name_ba : c.name_en, tone: COLOR_TONE[c.color] } : { id, name: '—', tone: 'neutral' };
  };
}

/** Categories offered when choosing one: live business ones (this firm's, shared or the SP's own), "other" last, then the system ones. */
export function pickerCategories(categories: readonly ExpenseCategory[] | undefined): ExpenseCategory[] {
  const live = (categories ?? []).filter((c) => !c.archived);
  const business = live.filter((c) => !c.code && !c.is_other);
  const other = live.filter((c) => c.is_other);
  return [...business, ...other, ...live.filter((c) => c.code)];
}
