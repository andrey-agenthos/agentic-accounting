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

/** The rows of the two tabs of "Čeka preduzetnika" (business 30.5): payments not yet due, and lines forwarded to the entrepreneur. */
export const waitingEntrepreneurCounts = (summary: ActionItemsSummary): { payments: number; lines: number } => ({
  payments: summary.month?.waiting_payments ?? 0, lines: summary.waiting_others,
});

/** The muted numbers of the menu by nav key (business 30.3): the rows of the pages where the move is not the member's. */
export function useWaitingCounts(): Readonly<Record<string, number>> {
  const { data } = useActionSummary();
  return {
    'waiting-entrepreneur': data ? waitingEntrepreneurCounts(data).payments + waitingEntrepreneurCounts(data).lines : 0,
    'waiting-statement': data?.month?.buckets.waiting_statement ?? 0,
  };
}
