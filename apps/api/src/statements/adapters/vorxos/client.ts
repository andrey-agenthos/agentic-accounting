import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FailureReason } from '@sp/contracts';
import { ProviderRejectedError } from '../../ports';
import { CreateResponseSchema, RawJobSchema, VORXOS_TERMINAL, mapFailure, type RawJob, type VorxosCreateRequest } from './contract';

export type VorxosClientConfig = {
  baseUrl: string;
  apiKey: string;
  webhookSecret: string;
  /** Where VorxOS posts results: `{API_BASE_URL}/api/webhooks/vorxos`. */
  webhookUrl: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  now?: () => number;
};

export const VORXOS_CLIENT = Symbol('VORXOS_CLIENT');

/** True for localhost, loopback and `.local`/`.localhost` hosts: nothing outside this machine can reach them. */
export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost') || h.endsWith('.local');
  } catch { return false; }
}
const WEBHOOK_TOLERANCE_S = 300;
const RETRY_AFTER_CAP_MS = 30_000;
const CACHE_TTL_MS = 60 * 60_000;
const CACHE_MAX = 500;

/**
 * The signature header of a VorxOS webhook. VorxOS sends `X-Extract-Signature`; `X-Vorxos-Signature` was our assumed
 * name before the real contract was known and is still read so older senders and fixtures keep working.
 */
export function vorxosSignatureHeader(headers: Record<string, string | string[] | undefined>): string | undefined {
  const v = headers['x-extract-signature'] ?? headers['x-vorxos-signature'];
  return Array.isArray(v) ? v[0] : v;
}

/**
 * The job a VorxOS webhook is about. Job events carry the job resource (`data.job.id`), document events `data.job_id`;
 * a top-level `job_id` was our assumed shape before the real contract. Undefined for events without a job (`PING`).
 */
export function vorxosWebhookJobId(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const b = body as { job_id?: unknown; data?: { job?: { id?: unknown }; job_id?: unknown } };
  const id = b.data?.job?.id ?? b.data?.job_id ?? b.job_id;
  return typeof id === 'string' && id ? id : undefined;
}

/** The VorxOS webhook signature (`t=<unix>,v1=<hex>` over `<t>.<raw body>`), shared by every route VorxOS posts to. */
export function verifyVorxosSignature(secret: string, rawBody: string, header: string | undefined, nowFn: () => number = Date.now): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=', 2) as [string, string]));
  const t = Number(parts['t']);
  const v1 = parts['v1'];
  if (!Number.isFinite(t) || !v1) return false;
  if (Math.abs(nowFn() / 1000 - t) > WEBHOOK_TOLERANCE_S) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const given = Buffer.from(v1, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Thin HTTP client: auth, retries with backoff, error mapping, webhook verification, a cache of webhook-delivered results. No payload knowledge (that is `contract.ts`). */
export class VorxosClient {
  private readonly f: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly finished = new Map<string, { job: RawJob; at: number }>();

  constructor(private readonly cfg: VorxosClientConfig) {
    this.f = cfg.fetch ?? fetch;
    this.sleep = cfg.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Undefined when our API is only reachable locally (VorxOS cannot call it): results are then polled, never pushed. */
  get webhookUrl(): string | undefined { return isLocalUrl(this.cfg.webhookUrl) ? undefined : this.cfg.webhookUrl; }

  async createJob(req: VorxosCreateRequest, idempotencyKey: string): Promise<{ id: string }> {
    const res = await this.call('POST', '/v1/jobs', req, { 'Idempotency-Key': idempotencyKey });
    const parsed = CreateResponseSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new Error('VorxOS: unexpected create response');
    return { id: parsed.data.id };
  }

  /** A result delivered by webhook is served once from memory; otherwise the API is read. */
  async getJob(id: string): Promise<RawJob> {
    const hit = this.finished.get(id);
    if (hit) { this.finished.delete(id); return hit.job; }
    return this.fetchJob(id);
  }

  private async fetchJob(id: string): Promise<RawJob> {
    const res = await this.call('GET', `/v1/jobs/${encodeURIComponent(id)}`);
    const parsed = RawJobSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new Error('VorxOS: unexpected job response');
    return parsed.data;
  }

  /**
   * Any other VorxOS endpoint (email intake, client groups): JSON in, JSON out (null for 204), same auth, retries and error
   * mapping. A refusal (4xx) is a `VorxosHttpError` whose `body` is VorxOS's error JSON, so callers can read `error.details`.
   */
  async json<T = unknown>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await this.call(method, path, body, headers);
    if (res.status === 204) return null as T;
    return (await res.json().catch(() => null)) as T;
  }

  /** `t=<unix>,v1=<hex>` over `<t>.<raw body>`; five minutes of clock tolerance. */
  verifySignature(rawBody: string, header: string | undefined): boolean {
    return verifyVorxosSignature(this.cfg.webhookSecret, rawBody, header, this.cfg.now);
  }

  /** A verified webhook: re-read the job (the body is never trusted) and remember it if finished. Idempotent. */
  async onWebhook(jobId: string): Promise<RawJob> {
    const job = await this.fetchJob(jobId);
    if (VORXOS_TERMINAL.includes(job.status)) {
      if (this.finished.size >= CACHE_MAX) for (const [k, v] of this.finished) if (Date.now() - v.at > CACHE_TTL_MS || this.finished.size >= CACHE_MAX) this.finished.delete(k);
      this.finished.set(job.id, { job, at: Date.now() });
    }
    return job;
  }

  private async call(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Response> {
    const max = this.cfg.maxAttempts ?? 4;
    const base = this.cfg.baseDelayMs ?? 500;
    let last: unknown;
    for (let attempt = 1; attempt <= max; attempt++) {
      let wait = Math.min(base * 2 ** (attempt - 1), RETRY_AFTER_CAP_MS) * (0.75 + Math.random() * 0.5);
      try {
        const res = await this.f(`${this.cfg.baseUrl.replace(/\/$/, '')}${path}`, {
          method,
          headers: { authorization: `Bearer ${this.cfg.apiKey}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...extra },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 30_000),
        });
        if (res.ok) return res;
        if (res.status === 429) {
          const ra = Number(res.headers.get('retry-after'));
          if (Number.isFinite(ra) && ra > 0) wait = Math.min(ra * 1000, RETRY_AFTER_CAP_MS);
        } else if (res.status !== 408 && res.status < 500) {
          throw await this.reject(res); // 4xx other than 408/429: not retryable
        }
        last = new Error(`VorxOS ${method} ${path}: HTTP ${res.status}`);
      } catch (e) {
        if (e instanceof ProviderRejectedError || e instanceof VorxosHttpError) throw e;
        last = e; // network error or timeout
      }
      if (attempt < max) await this.sleep(wait);
    }
    throw last instanceof Error ? last : new Error('VorxOS request failed');
  }

  /** 402 is "out of credits" (the platform admin must top up); 413 and 4xx with a known code are the user's file. */
  private async reject(res: Response): Promise<Error> {
    const text = await res.text().catch(() => '');
    let code: string | undefined;
    try { const j = JSON.parse(text) as { error?: { code?: string } | string; code?: string }; code = typeof j.error === 'string' ? j.error : (j.error?.code ?? j.code); } catch { /* not JSON */ }
    const reason: FailureReason | null = res.status === 402 ? 'INSUFFICIENT_CREDITS' : res.status === 413 ? 'FILE_TOO_LARGE' : (res.status === 400 || res.status === 415 || res.status === 422) && mapFailure(code) !== 'INTERNAL' ? mapFailure(code) : null;
    if (reason) return new ProviderRejectedError(reason, `VorxOS ${res.status}`);
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return new VorxosHttpError(res.status, text.slice(0, 200), body);
  }
}

export class VorxosHttpError extends Error {
  constructor(readonly status: number, detail: string, readonly body: unknown = null) { super(`VorxOS HTTP ${status}: ${detail}`); }

  /** VorxOS's `error.details.reason` (e.g. `ADDRESS_TAKEN`), when it sent one. */
  get reason(): string | undefined {
    const r = (this.body as { error?: { details?: { reason?: unknown } } } | null)?.error?.details?.reason;
    return typeof r === 'string' ? r : undefined;
  }

  get details(): Record<string, unknown> {
    const d = (this.body as { error?: { details?: unknown } } | null)?.error?.details;
    return d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
  }
}
