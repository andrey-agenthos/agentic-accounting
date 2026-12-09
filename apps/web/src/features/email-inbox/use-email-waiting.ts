import { useQuery } from '@tanstack/react-query';
import { fetchEmailMessagesWaiting } from '@/api';
import { useCan } from '../statements/use-role';

export const WAITING_KEY = ['firm', 'email-messages', 'waiting'];

/** How many held messages wait for a decision; 0 for those who cannot decide. Refreshed once a minute and on window focus. */
export function useEmailWaiting(enabled = true): number {
  const can = useCan()('email_messages:read');
  const { data } = useQuery({ queryKey: WAITING_KEY, queryFn: fetchEmailMessagesWaiting, enabled: enabled && can, staleTime: 30_000, refetchInterval: 60_000 });
  return can ? (data?.held ?? 0) : 0;
}
