import { createHash } from 'node:crypto';

export type ReportContext = { requestId?: string; firmId?: string; method?: string; route?: string; release?: string };

/** Sends unexpected errors to an external tracker. Behind a port: no-op without a DSN, fake in tests (tech spec 10 §10.3). */
export interface ErrorReporter {
  capture(err: unknown, ctx?: ReportContext): void;
}

export class NoopErrorReporter implements ErrorReporter {
  capture(): void {}
}

/** Collects what it is given; tests assert on it. */
export class MemoryErrorReporter implements ErrorReporter {
  readonly captured: Array<{ err: unknown; ctx: ReportContext | undefined }> = [];
  capture(err: unknown, ctx?: ReportContext): void {
    this.captured.push({ err, ctx });
  }
}

/**
 * Minimal Sentry client over the envelope endpoint, so the API needs no SDK yet. It sends the error type, message
 * and stack plus request id and firm id; never request bodies, headers or user fields (no personal data in telemetry).
 */
export class SentryReporter implements ErrorReporter {
  private readonly endpoint: string;
  private readonly key: string;

  constructor(
    dsn: string,
    private readonly opts: { environment: string; release?: string; fetchImpl?: typeof fetch; onError?: (e: unknown) => void } = { environment: 'production' },
  ) {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/^\//, '');
    this.key = u.username;
    this.endpoint = `${u.protocol}//${u.host}/api/${projectId}/envelope/`;
  }

  capture(err: unknown, ctx: ReportContext = {}): void {
    const e = err instanceof Error ? err : new Error(String(err));
    const eventId = createHash('sha256').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 32);
    const event = {
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: 'node',
      level: 'error',
      environment: this.opts.environment,
      ...(this.opts.release ? { release: this.opts.release } : {}),
      tags: { request_id: ctx.requestId, firm_id: ctx.firmId, route: ctx.route, method: ctx.method },
      exception: { values: [{ type: e.name, value: e.message, stacktrace: { frames: parseStack(e.stack) } }] },
    };
    const body = [JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }), JSON.stringify({ type: 'event' }), JSON.stringify(event)].join('\n');
    const f = this.opts.fetchImpl ?? fetch;
    void f(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-sentry-envelope', 'x-sentry-auth': `Sentry sentry_version=7, sentry_client=sp-api/1, sentry_key=${this.key}` },
      body,
      signal: AbortSignal.timeout(5000),
    }).catch((error: unknown) => this.opts.onError?.(error));
  }
}

function parseStack(stack: string | undefined): Array<{ function: string; filename: string; lineno?: number }> {
  if (!stack) return [];
  const frames = [];
  for (const line of stack.split('\n').slice(1)) {
    const m = /^\s*at (?:(.+?) \()?(.+?)(?::(\d+))?(?::\d+)?\)?$/.exec(line);
    if (m) frames.push({ function: m[1] ?? '<anonymous>', filename: m[2]!, ...(m[3] ? { lineno: Number(m[3]) } : {}) });
  }
  return frames.reverse(); // Sentry wants the oldest frame first
}
