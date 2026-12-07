import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EmailError, ResendEmailTransport, SuppressionAwareTransport, MemoryEmailTransport } from './email';

type Seen = { method: string; url: string; headers: IncomingMessage['headers']; body: any };
let server: Server;
let base: string;
let seen: Seen[];
/** What the fake answers, per call; the last entry repeats. */
let script: Array<{ status: number; json?: unknown; headers?: Record<string, string> }>;

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString() || '{}') });
      const step = script[Math.min(seen.length - 1, script.length - 1)]!;
      res.writeHead(step.status, { 'content-type': 'application/json', ...step.headers });
      res.end(JSON.stringify(step.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { seen = []; script = [{ status: 200, json: { id: 'em_1' } }]; });

const transport = (attempts = 3) => new ResendEmailTransport('re_test_key', 'Knjigovodstvo SP <no-reply@mail.example.test>', { baseUrl: base, attempts, sleep: async () => {} });
const mail = { to: 'kupac@acme.test', subject: 'Faktura 001/2026', text: 'Poštovani', html: '<p>Poštovani</p>' };

describe('ResendEmailTransport against a local fake', () => {
  it('posts the message with auth, an idempotency key, tags, reply-to, copies and attachments', async () => {
    const res = await transport().deliver({
      ...mail, cc: ['knjigovodja@biro.test'], replyTo: 'sp@firma.test', fromName: 'Firma "Test" <x>', category: 'invoice',
      attachments: [{ filename: 'f.pdf', content: Buffer.from('%PDF-1.4'), contentType: 'application/pdf' }],
    });
    expect(res).toEqual({ id: 'em_1' });
    expect(seen).toHaveLength(1);
    const s = seen[0]!;
    expect(s.method).toBe('POST');
    expect(s.url).toBe('/emails');
    expect(s.headers.authorization).toBe('Bearer re_test_key');
    expect(String(s.headers['idempotency-key'])).toMatch(/^[0-9a-f-]{36}$/);
    expect(s.body).toEqual({
      from: 'Firma Test x <no-reply@mail.example.test>', to: ['kupac@acme.test'], cc: ['knjigovodja@biro.test'], reply_to: 'sp@firma.test',
      subject: 'Faktura 001/2026', text: 'Poštovani', html: '<p>Poštovani</p>', tags: [{ name: 'category', value: 'invoice' }],
      attachments: [{ filename: 'f.pdf', content: Buffer.from('%PDF-1.4').toString('base64'), content_type: 'application/pdf' }],
    });
  });

  it('sends the caller\'s idempotency key, and the same key on every retry', async () => {
    script = [{ status: 503 }, { status: 429, headers: { 'retry-after': '1' } }, { status: 200, json: { id: 'em_2' } }];
    const res = await transport().deliver({ ...mail, idempotencyKey: 'notification:42' });
    expect(res.id).toBe('em_2');
    expect(seen.map((s) => s.headers['idempotency-key'])).toEqual(['notification:42', 'notification:42', 'notification:42']);
  });

  it('gives up after the attempts and says the error is retryable', async () => {
    script = [{ status: 500, json: { name: 'internal_server_error', message: 'boom' } }];
    const err = await transport(2).deliver(mail).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EmailError);
    expect(err).toMatchObject({ kind: 'unavailable', status: 500, retryable: true });
    expect(seen).toHaveLength(2);
  });

  it.each([
    [400, 'invalid'], [422, 'invalid'], [401, 'auth'], [403, 'auth'], [409, 'rejected'],
  ] as const)('maps %i to %s and does not retry', async (status, kind) => {
    script = [{ status, json: { name: 'x', message: 'why' } }];
    const err = await transport().deliver(mail).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind, status, retryable: false });
    expect((err as Error).message).toContain('why');
    expect(seen).toHaveLength(1);
  });

  it('a refused connection is an unavailable error, retried', async () => {
    const dead = new ResendEmailTransport('k', 'a@b.test', { baseUrl: 'http://127.0.0.1:1', attempts: 2, sleep: async () => {} });
    await expect(dead.deliver(mail)).rejects.toMatchObject({ kind: 'unavailable', retryable: true });
  });

  it('omits empty optional fields', async () => {
    await transport().send({ to: 'a@b.test', subject: 's', text: 't' });
    expect(Object.keys(seen[0]!.body).sort()).toEqual(['from', 'subject', 'text', 'to']);
  });
});

describe('SuppressionAwareTransport', () => {
  it('refuses a suppressed addressee, drops a suppressed copy, sends the rest', async () => {
    const inner = new MemoryEmailTransport();
    const t = new SuppressionAwareTransport(inner, async (a) => a.startsWith('bad'));
    await expect(t.deliver({ to: 'bad@x.test', subject: 's', text: 't' })).rejects.toMatchObject({ kind: 'suppressed', retryable: false });
    expect(inner.outbox).toHaveLength(0);
    const r = await t.deliver({ to: 'good@x.test', cc: ['bad-cc@x.test', 'ok-cc@x.test'], subject: 's', text: 't' });
    expect(r.id).toBeDefined();
    expect(inner.outbox[0]!.cc).toEqual(['ok-cc@x.test']);
    await t.send({ to: 'good@x.test', cc: ['bad-cc@x.test'], subject: 's', text: 't' });
    expect(inner.outbox[1]).not.toHaveProperty('cc');
  });
});
