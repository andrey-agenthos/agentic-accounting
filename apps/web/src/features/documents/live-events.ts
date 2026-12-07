import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

type Live = { type: string; entity: string; id: string; status?: string };

/**
 * One EventSource per open screen (tech spec 05 §5.3): messages carry ids and statuses only and are mapped to Query
 * invalidation. A dropped stream costs freshness, never correctness: the screens refetch on focus and the browser retries.
 */
export function useDocumentEvents(spId: string | undefined): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/events', { withCredentials: true });
    source.onmessage = (e: MessageEvent<string>) => {
      let m: Live;
      try { m = JSON.parse(e.data) as Live; } catch { return; }
      if (m.entity === 'notification') {
        void qc.invalidateQueries({ queryKey: ['notifications'] });
      } else if (m.entity === 'document') {
        if (spId) void qc.invalidateQueries({ queryKey: ['sp', spId] });
        void qc.invalidateQueries({ queryKey: ['firm', 'credits'] });
      }
    };
    return () => source.close();
  }, [qc, spId]);
}
