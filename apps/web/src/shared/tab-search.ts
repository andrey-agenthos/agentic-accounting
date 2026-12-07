/** Route search of tabbed pages: the selected tab lives in the URL (`?tab=`). */
export type TabSearch = { tab?: string };
export const validateTabSearch = (s: Record<string, unknown>): TabSearch => (typeof s.tab === 'string' && s.tab ? { tab: s.tab } : {});
