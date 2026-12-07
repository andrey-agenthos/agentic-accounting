import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

type Live = { type: string; entity: string; id: string; status?: string };

/**
 * Live progress (tech spec 05 §5.3): one EventSource per open screen; messages carry ids and statuses only and are
 * mapped to Query invalidation. When the stream is down the browser retries on its own and the screens keep their
 * 5 s polling, so a dropped connection costs freshness, never correctness.
 */
export function useLiveEvents(spId: string): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/events', { withCredentials: true });
    source.onmessage = (e: MessageEvent<string>) => {
      let m: Live;
      try { m = JSON.parse(e.data) as Live; } catch { return; }
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      if (m.entity === 'statement_upload') void qc.invalidateQueries({ queryKey: ['sp', spId, 'uploads'] });
    };
    return () => source.close();
  }, [qc, spId]);
}
