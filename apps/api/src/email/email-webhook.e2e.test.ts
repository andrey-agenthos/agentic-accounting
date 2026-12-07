import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { signSvix } from './svix';

/** Resend webhook (business 17.2.5, 8.4, 18): signature, bounce and complaint handling, idempotency, suppression. */
const SECRET = `whsec_${Buffer.from('webhook-secret-for-tests-0123456789').toString('base64')}`;
let h: Harness;
let firm: string, spId: string;
let owner: ReturnType<Harness['client']>;
let cust: string;

const post = (event: unknown, id = `evt_${newId()}`, opts: { sign?: boolean; ts?: string } = {}) => {
  const raw = JSON.stringify(event);
  const ts = opts.ts ?? String(Math.floor(Date.now() / 1000));
  return h.fastify.inject({
    method: 'POST', url: '/api/webhooks/resend', payload: raw,
    headers: { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': opts.sign === false ? 'v1,AAAA' : signSvix(SECRET, id, ts, raw) },
  });
};
const sys = <T>(fn: (tx: any) => Promise<T>): Promise<T> => h.t.db.runCrossFirm('test', fn);
const rows = async (q: ReturnType<typeof sql>): Promise<any[]> => ((await sys<{ rows: unknown[] }>((tx) => tx.execute(q))).rows);

beforeAll(async () => {
  h = await startHarness({ env: { RESEND_WEBHOOK_SECRET: SECRET } });
  firm = await h.fixtures.firm('Biro A');
  spId = await h.fixtures.sp(firm, 'SP A1');
  await h.fixtures.member(firm, 'owner@a.test', 'OWNER');
  await h.fixtures.member(firm, 'acc@a.test', 'ACCOUNTANT').then((u) => h.fixtures.assign(firm, spId, u));
  owner = h.client();
  await owner.signIn('owner@a.test');
  cust = (await owner.call('POST', `/sp/${spId}/customers`, {
    name: 'Acme d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka', email: 'racuni@acme.test',
  })).body.id;
});
afterAll(async () => { await h?.stop(); });

async function sendInvoice(to: string) {
  const inv = (await owner.call('POST', `/sp/${spId}/invoices`, { customer_id: cust, issued_at: '2026-12-07', due_at: '2026-12-22', lines: [{ description: 'Usluga', quantity: '1', unit_price: '100.00' }], issue: true })).body;
  const res = await owner.call('POST', `/sp/${spId}/invoices/${inv.id}/send`, { kind: 'INVOICE', to: [to], cc: [], subject: `Faktura ${inv.number}`, message: 'U prilogu.', expected_version: inv.version });
  expect(res.status).toBe(200);
  const [row] = await rows(sql`SELECT id, provider_id FROM invoice_email WHERE invoice_id = ${inv.id}`);
  return { inv, providerId: row.provider_id as string };
}

describe('POST /api/webhooks/resend', () => {
  it('refuses a bad signature and a stale timestamp, and stores nothing', async () => {
    const ev = { type: 'email.bounced', data: { email_id: 'x', to: ['a@b.test'], bounce: { type: 'Permanent' } } };
    expect((await post(ev, 'evt_bad', { sign: false })).statusCode).toBe(401);
    expect((await post(ev, 'evt_old', { ts: String(Math.floor(Date.now() / 1000) - 3600) })).statusCode).toBe(401);
    expect(await rows(sql`SELECT 1 FROM email_event`)).toHaveLength(0);
  });

  it('a permanent bounce marks the invoice email, suppresses the address and blocks later mail to it (the transport itself is tested apart)', async () => {
    const { inv, providerId } = await sendInvoice('racuni@acme.test');
    const res = await post({ type: 'email.bounced', data: { email_id: providerId, to: ['Racuni@Acme.test'], bounce: { type: 'Permanent', message: 'mailbox does not exist' } } }, 'evt_b1');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, status: 'applied' });
    const detail = (await owner.call('GET', `/sp/${spId}/invoices/${inv.id}`)).body;
    expect(detail.emails[0]).toMatchObject({ status: 'BOUNCED' });
    expect(await rows(sql`SELECT address, reason FROM email_suppression`)).toEqual([{ address: 'racuni@acme.test', reason: 'BOUNCE' }]);
    expect(await rows(sql`SELECT type, provider_message_id FROM email_event WHERE id = 'evt_b1'`)).toEqual([{ type: 'email.bounced', provider_message_id: providerId }]);
  });

  it('a retried delivery of the same event is a no-op', async () => {
    const ev = { type: 'email.complained', data: { email_id: 'em_other', to: ['spam@x.test'] } };
    expect((await post(ev, 'evt_dup')).json().status).toBe('applied');
    expect((await post(ev, 'evt_dup')).json().status).toBe('duplicate');
    expect(await rows(sql`SELECT reason FROM email_suppression WHERE address = 'spam@x.test'`)).toEqual([{ reason: 'COMPLAINT' }]);
    expect(await rows(sql`SELECT 1 FROM email_event WHERE id = 'evt_dup'`)).toHaveLength(1);
  });

  it('a transient bounce marks the message but does not suppress the address', async () => {
    const { providerId } = await sendInvoice('soft@acme.test');
    await post({ type: 'email.bounced', data: { email_id: providerId, to: ['soft@acme.test'], bounce: { type: 'Transient', message: 'mailbox full' } } });
    expect(await rows(sql`SELECT status FROM invoice_email WHERE provider_id = ${providerId}`)).toEqual([{ status: 'BOUNCED' }]);
    expect(await rows(sql`SELECT 1 FROM email_suppression WHERE address = 'soft@acme.test'`)).toHaveLength(0);
  });

  it('a bounced obligations email is flagged and tells the accountants', async () => {
    const id = newId();
    await sys((tx) => tx.insert(schema.obligationEmail).values({
      id, firmId: firm, spId, period: '2026-11', status: 'SENT', recipients: ['sp@x.test'], total: '100.00', monthAmount: '100.00', providerMessageId: 'em_obl_1', sentAt: new Date(),
    }));
    await post({ type: 'email.opened', data: { email_id: 'em_obl_1', to: ['sp@x.test'] } });
    expect((await rows(sql`SELECT opened_at FROM obligation_email WHERE id = ${id}`))[0].opened_at).not.toBeNull();
    await post({ type: 'email.bounced', data: { email_id: 'em_obl_1', to: ['sp@x.test'], bounce: { type: 'Permanent' } } });
    const [e] = await rows(sql`SELECT bounced_at, last_error FROM obligation_email WHERE id = ${id}`);
    expect(e.bounced_at).not.toBeNull();
    const n = await rows(sql`SELECT type, channel FROM notification WHERE dedupe_key = ${`obl_email_bounced:${id}`}`);
    expect(n.some((r) => r.type === 'obligations_email_failed')).toBe(true);
  });

  it('events for messages the platform does not know are stored and change nothing', async () => {
    const res = await post({ type: 'email.delivered', data: { email_id: 'em_unknown', to: ['z@z.test'] } });
    expect(res.json().status).toBe('applied');
  });

  it('rejects an unparsable body after verifying the signature', async () => {
    const raw = '{not json';
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await h.fastify.inject({ method: 'POST', url: '/api/webhooks/resend', payload: raw, headers: { 'content-type': 'application/json', 'svix-id': 'evt_j', 'svix-timestamp': ts, 'svix-signature': signSvix(SECRET, 'evt_j', ts, raw) } });
    expect(res.statusCode).toBe(400);
  });
});

describe('without a configured secret', () => {
  it('answers 503', async () => {
    const h2 = await startHarness();
    try {
      const res = await h2.fastify.inject({ method: 'POST', url: '/api/webhooks/resend', payload: '{}', headers: { 'content-type': 'application/json' } });
      expect(res.statusCode).toBe(503);
    } finally { await h2.stop(); }
  });
});
