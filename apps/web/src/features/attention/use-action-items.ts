import type { ActionItemsSummary } from '@sp/contracts';
import { useQuery } from '@tanstack/react-query';
import { fetchActionItemsSummary } from '@/api';
import { useCan } from '../statements/use-role';

export const ACTION_ITEMS_KEY = ['firm', 'action-items'] as const;

/** What waits for the member, by group; empty for those who cannot resolve anything. Refreshed every minute and on window focus. */
export function useActionSummary(): { data: ActionItemsSummary | undefined; isPending: boolean } {
  const can = useCan()('review:read');
  const { data, isPending } = useQuery({
    queryKey: [...ACTION_ITEMS_KEY, 'summary'], queryFn: fetchActionItemsSummary, enabled: can,
    staleTime: 30_000, refetchInterval: 60_000, refetchOnWindowFocus: true,
  });
  return { data, isPending: can && isPending };
}
