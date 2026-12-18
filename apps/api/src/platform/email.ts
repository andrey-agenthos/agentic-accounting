import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';

/** `contentId`: an inline image the HTML part shows as `cid:{contentId}` (a firm's logo), not a file to download. */
export type EmailAttachment = { filename: string; content: Buffer; contentType: string; contentId?: string | undefined };
export type OutgoingEmail = {
  to: string; subject: string; text: string; replyTo?: string;
  /** Additive fields for mail sent on behalf of an SP (business 17.2.5): copies, a display name on the platform address, files. */
  cc?: string[]; fromName?: string; attachments?: EmailAttachment[];
  /** HTML part rendered from the same blocks as `text` (packages/email). */
  html?: string;
  /** What the mail is, for the provider's dashboard and webhooks (`obligations`, `invoice`, `invitation`, …). */
  category?: string;
  /** The same key within 24 hours is the same message: a retry never sends twice. Defaults to a random key per call. */
  idempotencyKey?: string;
};
export type SendResult = { id?: string };

/** Why a send failed, so callers can decide between "retry later" and "this address will never work". */
export type EmailErrorKind = 'invalid' | 'auth' | 'rate_limited' | 'unavailable' | 'rejected' | 'suppressed';
export class EmailError extends Error {
  constructor(readonly kind: EmailErrorKind, message: string, readonly status?: number, readonly retryAfterMs?: number) {
    super(message);
    this.name = 'EmailError';
  }
  get retryable(): boolean {
    return this.kind === 'rate_limited' || this.kind === 'unavailable';
  }
}

/**
 * The port behind every outgoing email (tech spec 01). Production binds Resend; development logs the message so an
 * invitation link can be copied from the console; tests bind the in-memory transport and read the outbox.
 */
export interface EmailTransport {
  send(mail: OutgoingEmail): Promise<void>;
  /** Like `send`, and says what the provider answered (its message id). Optional: callers fall back to `send`. */
  deliver?(mail: OutgoingEmail): Promise<SendResult>;
}

/** `deliver` when the transport has it, else `send`: the provider's message id when there is one. */
export async function deliverMail(transport: EmailTransport, mail: OutgoingEmail): Promise<SendResult> {
  if (transport.deliver) return transport.deliver(mail);
  await transport.send(mail);
  return {};
}

export type ResendOptions = {
  /** Test seam: the fake server's URL. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Attempts in total for a 429, 5xx or network failure (idempotency keys make the retry safe). */
  attempts?: number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
};

const TAG_VALUE = /[^A-Za-z0-9_-]/g;

/** Resend over its HTTP API (https://resend.com/docs/api-reference/emails/send-email). */
export class ResendEmailTransport implements EmailTransport {
  private readonly baseUrl: string;
  private readonly http: typeof fetch;
  private readonly attempts: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;

  constructor(private readonly apiKey: string, private readonly from: string, opts: ResendOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? 'https://api.resend.com').replace(/\/$/, '');
    this.http = opts.fetch ?? fetch;
    this.attempts = opts.attempts ?? 3;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  async send(mail: OutgoingEmail): Promise<void> {
    await this.deliver(mail);
  }

  async deliver(mail: OutgoingEmail): Promise<SendResult> {
    const key = mail.idempotencyKey ?? randomUUID();
    const body = JSON.stringify(this.payload(mail));
    let last: EmailError | undefined;
    for (let attempt = 1; attempt <= this.attempts; attempt++) {
      try {
        return await this.post(body, key);
      } catch (err) {
        const e = err instanceof EmailError ? err : new EmailError('unavailable', `Resend unreachable: ${err instanceof Error ? err.message : String(err)}`);
        last = e;
        if (!e.retryable || attempt === this.attempts) throw e;
        await this.sleep(e.retryAfterMs ?? Math.min(250 * 2 ** (attempt - 1), 4_000));
      }
    }
    throw last ?? new EmailError('unavailable', 'Resend: no attempt made');
  }

  private payload(mail: OutgoingEmail): Record<string, unknown> {
    const address = /<([^>]+)>/.exec(this.from)?.[1] ?? this.from;
    const from = mail.fromName ? `${mail.fromName.replace(/["<>]/g, '')} <${address}>` : this.from;
    return {
      from, to: [mail.to], subject: mail.subject, text: mail.text,
      ...(mail.html ? { html: mail.html } : {}),
      ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
      ...(mail.cc?.length ? { cc: mail.cc } : {}),
      ...(mail.category ? { tags: [{ name: 'category', value: mail.category.replace(TAG_VALUE, '_').slice(0, 256) }] } : {}),
      ...(mail.attachments?.length ? { attachments: mail.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64'), content_type: a.contentType, ...(a.contentId ? { content_id: a.contentId } : {}) })) } : {}),
    };
  }

  private async post(body: string, idempotencyKey: string): Promise<SendResult> {
    const res = await this.http(`${this.baseUrl}/emails`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (res.ok) {
      const json = (await res.json().catch(() => ({}))) as { id?: string };
      return json.id ? { id: json.id } : {};
    }
    const detail = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
    const text = `Resend answered ${res.status}${detail.name ? ` ${detail.name}` : ''}${detail.message ? `: ${detail.message}` : ''}`;
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after'));
      throw new EmailError('rate_limited', text, 429, Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, 10_000) : undefined);
    }
    if (res.status >= 500) throw new EmailError('unavailable', text, res.status);
    if (res.status === 401 || res.status === 403) throw new EmailError('auth', text, res.status);
    if (res.status === 400 || res.status === 422) throw new EmailError('invalid', text, res.status);
    // 409 (idempotency key reused with a different payload) and anything else unexpected.
    throw new EmailError('rejected', text, res.status);
  }
}

/** Refuses an addressee that bounced for good or complained: nothing is sent and the provider is not asked. Suppressed copies are dropped. */
export class SuppressionAwareTransport implements EmailTransport {
  constructor(private readonly inner: EmailTransport, private readonly isSuppressed: (address: string) => Promise<boolean>) {}

  async send(mail: OutgoingEmail): Promise<void> {
    await this.deliver(mail);
  }

  async deliver(mail: OutgoingEmail): Promise<SendResult> {
    if (await this.isSuppressed(mail.to)) throw new EmailError('suppressed', `Address is on the suppression list: ${mail.to}`);
    // A suppressed copy is dropped; the message itself still goes to the recipient.
    const cc: string[] = [];
    for (const address of mail.cc ?? []) if (!(await this.isSuppressed(address))) cc.push(address);
    const { cc: _dropped, ...rest } = mail;
    return deliverMail(this.inner, cc.length ? { ...rest, cc } : rest);
  }
}

export class LogEmailTransport implements EmailTransport {
  private readonly log = new Logger('Email');
  async send(mail: OutgoingEmail): Promise<void> {
    this.log.log(`to=${mail.to} subject="${mail.subject}"${mail.attachments?.length ? ` attachments=${mail.attachments.map((a) => a.filename).join(',')}` : ''}\n${mail.text}`);
  }
}

/** Test double: keeps what was sent. */
export class MemoryEmailTransport implements EmailTransport {
  readonly outbox: OutgoingEmail[] = [];
  async send(mail: OutgoingEmail): Promise<void> {
    this.outbox.push(mail);
  }
  async deliver(mail: OutgoingEmail): Promise<SendResult> {
    await this.send(mail);
    return { id: `mem_${this.outbox.length}` };
  }
  last(to: string): OutgoingEmail | undefined {
    return [...this.outbox].reverse().find((m) => m.to === to);
  }
}
