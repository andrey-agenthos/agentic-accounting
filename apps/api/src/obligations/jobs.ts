import { Logger, type OnModuleDestroy } from '@nestjs/common';
import type { Jobs, RepeatSpec } from './ports';

type Handler = (payload: never) => Promise<void>;
type Repeatable = { name: string; cron: string; tz: string; handler: () => Promise<void>; lastKey: string };

/** Does `now` match the 5-field cron (numbers, `*`, comma lists) in `tz`? Enough for the schedules of this slice. */
export function cronMatches(cron: string, tz: string, now: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, minute: '2-digit', hour: '2-digit', day: '2-digit', month: '2-digit', weekday: 'short', hourCycle: 'h23' }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  const values = [Number(get('minute')), Number(get('hour')), Number(get('day')), Number(get('month')), dow];
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) throw new Error(`Bad cron "${cron}"`);
  return fields.every((f, i) => f === '*' || f.split(',').some((x) => Number(x) === values[i]));
}

/**
 * In-process adapter of the `Jobs` port: timers in the API process. Delays are dropped when `immediate` (tests), and
 * `idle()` waits until no job is running or scheduled to run now. A BullMQ adapter replaces it in production.
 */
export class InProcessJobs implements Jobs, OnModuleDestroy {
  private readonly log = new Logger('Jobs');
  private readonly handlers = new Map<string, Handler>();
  private readonly repeatables: Repeatable[] = [];
  private readonly pending = new Set<Promise<void>>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private ticker: NodeJS.Timeout | undefined;
  readonly durable = false;

  constructor(private readonly opts: { immediate: boolean; tick: boolean }) {}

  handle(name: string, handler: Handler): void {
    this.handlers.set(name, handler);
  }

  async enqueue(name: string, payload: unknown, opts: { delayMs?: number; jobId?: string } = {}): Promise<void> {
    const delay = this.opts.immediate ? 0 : (opts.delayMs ?? 0);
    const run = () => {
      const p = (async () => {
        const handler = this.handlers.get(name);
        if (!handler) return this.log.warn(`no handler for job ${name}`);
        try {
          await handler(payload as never);
        } catch (err) {
          this.log.error(`job ${name} failed: ${err instanceof Error ? err.stack : String(err)}`);
        }
      })().finally(() => this.pending.delete(p));
      this.pending.add(p);
    };
    if (delay <= 0) {
      // A macrotask, so the enqueuing transaction can commit before the handler looks for the row.
      const t = setTimeout(() => { this.timers.delete(t); run(); }, 0);
      this.timers.add(t);
    } else {
      const t = setTimeout(() => { this.timers.delete(t); run(); }, delay);
      t.unref();
      this.timers.add(t);
    }
  }

  repeat(name: string, spec: RepeatSpec, handler: () => Promise<void>): void {
    // Interval schedules belong to durable adapters; callers of the in-process adapter keep their own timer.
    if ('everyMs' in spec) return;
    const existing = this.repeatables.find((r) => r.name === name);
    if (existing) Object.assign(existing, spec, { handler });
    else this.repeatables.push({ name, ...spec, handler, lastKey: '' });
    if (this.opts.tick && !this.ticker) this.ticker = setInterval(() => void this.tick(new Date()), 30_000).unref();
  }

  /** Runs the repeatables due at `now` once per minute; public so a test can drive the clock. */
  async tick(now: Date): Promise<void> {
    const key = now.toISOString().slice(0, 16);
    for (const r of this.repeatables) {
      if (r.lastKey === key || !cronMatches(r.cron, r.tz, now)) continue;
      r.lastKey = key;
      await r.handler().catch((err: unknown) => this.log.error(`repeatable ${r.name} failed: ${err instanceof Error ? err.stack : String(err)}`));
    }
  }

  /** Waits until everything enqueued to run now has finished. */
  async idle(): Promise<void> {
    for (let i = 0; i < 200; i++) {
      const immediate = [...this.timers];
      if (this.pending.size === 0 && immediate.length === 0) return;
      await new Promise((r) => setTimeout(r, 5));
      await Promise.allSettled([...this.pending]);
    }
  }

  onModuleDestroy(): void {
    if (this.ticker) clearInterval(this.ticker);
    for (const t of this.timers) clearTimeout(t);
  }
}
