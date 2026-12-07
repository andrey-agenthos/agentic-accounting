import { Logger } from '@nestjs/common';

export type OutgoingEmail = { to: string; subject: string; text: string; replyTo?: string };

/**
 * The port behind every outgoing email (tech spec 01). Production binds Resend; development logs the message so an
 * invitation link can be copied from the console; tests bind the in-memory transport and read the outbox.
 */
export interface EmailTransport {
  send(mail: OutgoingEmail): Promise<void>;
}

export class ResendEmailTransport implements EmailTransport {
  constructor(private readonly apiKey: string, private readonly from: string) {}

  async send(mail: OutgoingEmail): Promise<void> {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: this.from, to: [mail.to], subject: mail.subject, text: mail.text, reply_to: mail.replyTo }),
    });
    if (!res.ok) throw new Error(`Resend rejected the message: ${res.status}`);
  }
}

export class LogEmailTransport implements EmailTransport {
  private readonly log = new Logger('Email');
  async send(mail: OutgoingEmail): Promise<void> {
    this.log.log(`to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
  }
}

/** Test double: keeps what was sent. */
export class MemoryEmailTransport implements EmailTransport {
  readonly outbox: OutgoingEmail[] = [];
  async send(mail: OutgoingEmail): Promise<void> {
    this.outbox.push(mail);
  }
  last(to: string): OutgoingEmail | undefined {
    return [...this.outbox].reverse().find((m) => m.to === to);
  }
}
