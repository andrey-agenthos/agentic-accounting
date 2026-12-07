import type { EventHub, LiveMessage } from '../ports';

type Sub = { firmId: string; spId?: string | undefined; spIds?: ReadonlySet<string> | undefined; listener: (m: LiveMessage, seq: number) => void };

/**
 * In-process hub behind the `EventHub` port. A Redis pub/sub adapter replaces it when the API and the worker are
 * separate processes (tech spec 05 §5.3); the SSE route and the services do not change.
 */
export class InProcessEventHub implements EventHub {
  private readonly subs = new Set<Sub>();
  private seq = 0;

  publish(scope: { firmId: string; spId: string }, message: LiveMessage): void {
    const seq = ++this.seq;
    for (const s of this.subs) {
      if (s.firmId !== scope.firmId) continue;
      if (s.spId && s.spId !== scope.spId) continue;
      if (s.spIds && !s.spIds.has(scope.spId)) continue;
      s.listener({ ...message }, seq);
    }
  }

  subscribe(scope: { firmId: string; spId?: string | undefined; spIds?: ReadonlySet<string> | undefined }, listener: (m: LiveMessage, seq: number) => void): () => void {
    const sub: Sub = { ...scope, listener };
    this.subs.add(sub);
    return () => void this.subs.delete(sub);
  }
}
