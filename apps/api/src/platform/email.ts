import { Logger } from '@nestjs/common';

export type EmailAttachment = { filename: string; content: Buffer; contentType: string };
export type OutgoingEmail = {
  to: string; subject: string; text: string; replyTo?: string;
  /** Additive fields for mail sent on behalf of an SP (business 17.2.5): copies, a display name on the platform address, files. */
  cc?: string[]; fromName?: string; attachments?: EmailAttachment[];
};
export type SendResult = { id?: string };

/**
 * The port behind every outgoing email (tech spec 01). Production binds Resend; development logs the message so an
 * invitation link can be copied from the console; tests bind the in-memory transport and read the outbox.
 */
export interface EmailTransport {
  send(mail: OutgoingEmail): Promise<void>;
  /** Like `send`, and says what the provider answered (its message id). Optional: callers fall back to `send`. */
  deliver?(mail: OutgoingEmail): Promise<SendResult>;
}

export class ResendEmailTransport implements EmailTransport {
  constructor(private readonly apiKey: string, private readonly from: string) {}

  async send(mail: OutgoingEmail): Promise<void> {
    await this.deliver(mail);
  }

  async deliver(mail: OutgoingEmail): Promise<SendResult> {
    const address = /<([^>]+)>/.exec(this.from)?.[1] ?? this.from;
    const from = mail.fromName ? `${mail.fromName.replace(/["<>]/g, '')} <${address}>` : this.from;
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from, to: [mail.to], subject: mail.subject, text: mail.text, reply_to: mail.replyTo,
        ...(mail.cc?.length ? { cc: mail.cc } : {}),
        ...(mail.attachments?.length ? { attachments: mail.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64') })) } : {}),
      }),
    });
    if (!res.ok) throw new Error(`Resend rejected the message: ${res.status}`);
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    return body.id ? { id: body.id } : {};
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
