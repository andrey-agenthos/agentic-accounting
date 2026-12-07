import { useSyncExternalStore } from 'react';

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', notify);
      return () => mql.removeEventListener('change', notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Phones: below 768 px lists become cards, dialogs become sheets (tech spec 06 §6.10). */
export function useIsMobile(): boolean {
  return useMediaQuery('(max-width: 767px)');
}
