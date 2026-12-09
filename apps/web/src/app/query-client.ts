import { MutationCache, QueryClient } from '@tanstack/react-query';

/**
 * Any saved change can resolve an item of "Čeka vas" (an answered line, an approved email, a paid obligation), so every
 * successful mutation refreshes its summary. It is one cheap request and the only place that has to know (tech 13.4).
 */
export const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
  mutationCache: new MutationCache({ onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['firm', 'action-items'] }); } }),
});
