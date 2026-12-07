import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker, type JobsOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Jobs, RepeatSpec } from '../obligations/ports';

type Handler = (payload: never) => Promise<void>;
type Repeatable = { spec: RepeatSpec; handler: () => Promise<void> };

export type BullJobsOptions = {
  /** Created with `maxRetriesPerRequest: null` (see `createRedis(url, { blocking: true })`). */
  connection: Redis;
  /** Close `connection` with the adapter. */
  ownsConnection?: boolean;
  /** Only the `worker` process (or a single `all` process) consumes; an `api` process only enqueues. */
  runWorkers: boolean;
  /** Key prefix in Redis, so environments sharing one Redis never meet. */
  prefix?: string;
  /** Tries per job before it lands in the failed set (the dead letter). Default 5. */
  attempts?: number;
  /** First retry delay; doubles each try. Default 5 s. */
  backoffMs?: number;
  defaultConcurrency?: number;
  /** Per queue, by queue name. Statement uploads stay at 1: one tick at a time. */
  concurrency?: Record<string, number>;
  /** Per queue rate limit enforced by BullMQ across all workers, e.g. `vorxos: { max: 10, duration: 60_000 }` (business 11.1). */
  limiters?: Record<string, { max: number; duration: number }>;
  /** Delay for an enqueue without `delayMs`, so the enqueuing transaction can commit first (the in-process adapter defers a macrotask). */
  commitGraceMs?: number;
  /** Called once a job has used its last attempt (reports to Sentry). */
  onFinalFailure?: (info: { name: string; error: Error; data: unknown }) => void;
};

/** `obligations.monthly` and `obligations.reminders` share the `obligations` queue; a name without a dot is its own queue. */
export function queueNameOf(job: string): string {
  return job.split('.')[0]!;
}

/**
 * BullMQ adapter of the `Jobs` port (tech spec 05 §5.1): one queue per area, repeatable jobs registered idempotently with
 * an explicit time zone, retries with exponential backoff, failed jobs kept as the dead letter. Handlers must be
 * idempotent: BullMQ delivers at least once.
 */
export class BullJobs implements Jobs, OnApplicationBootstrap, OnModuleDestroy {
  readonly durable = true;
  private readonly log = new Logger('BullJobs');
  private readonly handlers = new Map<string, Handler>();
  private readonly repeatables = new Map<string, Repeatable>();
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];

  constructor(private readonly opts: BullJobsOptions) {}

  private queue(name: string): Queue {
    const qn = queueNameOf(name);
    let q = this.queues.get(qn);
    if (!q) {
      q = new Queue(qn, {
        connection: this.opts.connection,
        prefix: this.opts.prefix ?? 'sp',
        defaultJobOptions: {
          attempts: this.opts.attempts ?? 5,
          backoff: { type: 'exponential', delay: this.opts.backoffMs ?? 5000 },
          removeOnComplete: { age: 3600, count: 1000 },
          removeOnFail: { age: 14 * 24 * 3600 },
        },
      });
      q.on('error', (err) => this.log.error(`queue ${qn}: ${err.message}`));
      this.queues.set(qn, q);
    }
    return q;
  }

  handle(name: string, handler: Handler): void {
    this.handlers.set(name, handler);
  }

  async enqueue(name: string, payload: unknown, opts: { delayMs?: number; jobId?: string } = {}): Promise<void> {
    const job: JobsOptions = { delay: opts.delayMs ?? this.opts.commitGraceMs ?? 750 };
    // An id means "at most one waiting": forget the job once it ends so the next enqueue with that id is accepted.
    if (opts.jobId) Object.assign(job, { jobId: opts.jobId, removeOnComplete: true, removeOnFail: true });
    await this.queue(name).add(name, payload ?? {}, job);
  }

  repeat(name: string, spec: RepeatSpec, handler: () => Promise<void>): void {
    this.repeatables.set(name, { spec, handler });
    this.queue(name);
  }

  /** Registers the schedules and starts a worker per queue that has handlers here. */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.opts.runWorkers) return;
    await this.registerSchedules();
    const names = new Set([...this.handlers.keys(), ...this.repeatables.keys()].map(queueNameOf));
    for (const qn of names) this.workers.push(this.startWorker(qn));
    await Promise.all(this.workers.map((w) => w.waitUntilReady()));
  }

  /** `upsertJobScheduler` replaces a scheduler with the same id, so booting any number of times leaves exactly one. */
  async registerSchedules(): Promise<void> {
    for (const [name, r] of this.repeatables) {
      const repeat = 'cron' in r.spec ? { pattern: r.spec.cron, tz: r.spec.tz } : { every: r.spec.everyMs };
      await this.queue(name).upsertJobScheduler(name, repeat, { name, data: {} });
    }
  }

  private startWorker(qn: string): Worker {
    const worker = new Worker(qn, (job) => this.process(job.name, job.data), {
      connection: this.opts.connection,
      prefix: this.opts.prefix ?? 'sp',
      concurrency: this.opts.concurrency?.[qn] ?? this.opts.defaultConcurrency ?? 5,
      ...(this.opts.limiters?.[qn] ? { limiter: this.opts.limiters[qn]! } : {}),
    });
    worker.on('error', (err) => this.log.error(`worker ${qn}: ${err.message}`));
    worker.on('failed', (job, err) => {
      if (!job) return;
      const last = job.attemptsMade >= (job.opts.attempts ?? 1);
      this.log.warn(`job ${job.name} failed (attempt ${job.attemptsMade}${last ? ', giving up' : ''}): ${err.message}`);
      if (last) this.opts.onFinalFailure?.({ name: job.name, error: err, data: job.data });
    });
    return worker;
  }

  private async process(name: string, data: unknown): Promise<void> {
    const repeatable = this.repeatables.get(name);
    if (repeatable) return repeatable.handler();
    const handler = this.handlers.get(name);
    if (!handler) throw new Error(`no handler for job ${name}`);
    await handler(data as never);
  }

  /** Waits for running jobs to finish, then closes. */
  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close()));
    await Promise.all([...this.queues.values()].map((q) => q.close()));
    if (this.opts.ownsConnection) await this.opts.connection.quit().catch(() => undefined);
  }
}
