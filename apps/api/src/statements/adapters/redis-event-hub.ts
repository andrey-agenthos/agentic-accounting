import { Logger, type OnModuleDestroy } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { EventHub, LiveMessage } from '../ports';

type Scope = { firmId: string; spId?: string | undefined; spIds?: ReadonlySet<string> | undefined };
type Sub = Scope & { listener: (m: LiveMessage, seq: number) => void };
type Wire = { spId: string; message: LiveMessage };

/** Appends the sequence number and publishes in one step, so a number is never handed out without its message. */
const PUBLISH_SCRIPT = `
local seq = redis.call('INCR', KEYS[2])
redis.call('PUBLISH', KEYS[1], seq .. '|' .. ARGV[1])
return seq`;

/**
 * Redis pub/sub adapter of `EventHub` (tech spec 05 §5.3). A message published by the worker reaches the SSE streams on
 * every API instance. One channel per firm (`firm:{id}`); each instance subscribes to a firm's channel while it has a
 * stream open for it and filters by SP locally, exactly like the in-process hub. `seq` is a global counter in Redis, so
 * stream ids increase across instances. Messages carry ids and status only, never business data.
 */
export class RedisEventHub implements EventHub, OnModuleDestroy {
  private readonly log = new Logger('EventHub');
  private readonly subs = new Map<string, Set<Sub>>();

  /** `pub` runs commands, `sub` is dedicated to subscriptions (a subscribed connection can do nothing else). */
  constructor(private readonly pub: Redis, private readonly sub: Redis, private readonly prefix = 'sp:') {
    this.sub.on('message', (channel: string, raw: string) => this.dispatch(channel, raw));
    this.sub.on('error', (err: Error) => this.log.warn(`subscriber: ${err.message}`));
    this.pub.on('error', (err: Error) => this.log.warn(`publisher: ${err.message}`));
    // After a reconnect ioredis resubscribes by itself; messages sent while down are lost, and clients refetch (spec 05 §5.3).
  }

  private channel(firmId: string): string {
    return `${this.prefix}firm:${firmId}`;
  }

  publish(scope: { firmId: string; spId: string }, message: LiveMessage): void {
    const wire: Wire = { spId: scope.spId, message };
    this.pub.eval(PUBLISH_SCRIPT, 2, this.channel(scope.firmId), `${this.prefix}seq`, JSON.stringify(wire))
      .catch((err: unknown) => this.log.warn(`publish failed: ${err instanceof Error ? err.message : String(err)}`));
  }

  subscribe(scope: Scope, listener: (m: LiveMessage, seq: number) => void): () => void {
    const channel = this.channel(scope.firmId);
    const entry: Sub = { ...scope, listener };
    let set = this.subs.get(channel);
    if (!set) {
      set = new Set();
      this.subs.set(channel, set);
      this.sub.subscribe(channel).catch((err: unknown) => this.log.warn(`subscribe failed: ${String(err)}`));
    }
    set.add(entry);
    return () => {
      const current = this.subs.get(channel);
      if (!current?.delete(entry) || current.size > 0) return;
      this.subs.delete(channel);
      this.sub.unsubscribe(channel).catch(() => undefined);
    };
  }

  private dispatch(channel: string, raw: string): void {
    const set = this.subs.get(channel);
    if (!set) return;
    const bar = raw.indexOf('|');
    let wire: Wire;
    try {
      wire = JSON.parse(raw.slice(bar + 1)) as Wire;
    } catch {
      return this.log.warn('dropped a malformed message');
    }
    const seq = Number(raw.slice(0, bar));
    for (const s of set) {
      if (s.spId && s.spId !== wire.spId) continue;
      if (s.spIds && !s.spIds.has(wire.spId)) continue;
      try {
        s.listener({ ...wire.message }, seq);
      } catch (err) {
        this.log.warn(`listener failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.subs.clear();
    await Promise.all([this.sub.quit(), this.pub.quit()]).catch(() => undefined);
  }
}
