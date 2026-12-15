import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import type { VorxosEmailEvent } from './email-events';
import { FakeEmailIntakeProvider } from './ports';

/** Held mail and its decisions (business 25.4, AC-25.2; tech 12.3, 12.5, 12.8). */
const SECRET = 'vorxos-webhook-secret-for-tests';
let h: Harness;
let provider: FakeEmailIntakeProvider;
let firm: string, sp1: string, sp2: string;
let owner: ReturnType<Harness['client']>, acc: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;
let address: string, otherAddress: string, otherFirm: string;

const sign = (raw: string) => {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex')}`;
};
const post = (event: unknown, opts: { signed?: boolean } = {}) => {
  const raw = JSON.stringify(event);
  return h.fastify.inject({
    method: 'POST', url: '/api/webhooks/vorxos/email', payload: raw,
    headers: { 'content-type': 'application/json', 'x-vorxos-signature': opts.signed === false ? 't=1,v1=00' : sign(raw) },
  });
};
const event = (type: VorxosEmailEvent['type'], p: { inbox?: string; id?: string; from: string; subject?: string; reason?: string | null; files?: string[] }): VorxosEmailEvent => ({
  id: `evt_${newId()}`, type, inbox_address: p.inbox ?? address,
  message: { id: p.id ?? `msg_${newId()}`, from: p.from, subject: p.subject ?? 'Izvod', received_at: new Date().toISOString(), reason: p.reason ?? null, attachments: (p.files ?? ['izvod.pdf']).map((filename) => ({ filename, size: 52_000, outcome: null })) },
});
/** What the inbox would do with mail from `from`, delivered as the event it would send. */
async function arrive(from: string, over: { inbox?: string; firmId?: string; files?: string[]; subject?: string } = {}) {
  const outcome = provider.outcomeFor(over.firmId ?? firm, from);
  const ev = event(outcome.type, { from, reason: outcome.reason, ...over });
  const res = await post(ev);
  expect(res.statusCode).toBe(200);
  return ev.message.id;
}
const listAll = async (c = owner, filter: unknown = undefined) => (await c.call('POST', '/firm/email-messages/query', { first: 100, ...(filter ? { filter } : {}) })).body.items as { id: string; from_address: string; status: string; reason: string | null; file_names: string }[];
const byFrom = async (from: string) => (await listAll()).filter((m) => m.from_address === from);
const sys = (fn: (tx: any) => Promise<any>): Promise<any> => h.t.db.runCrossFirm('test', fn);

beforeAll(async () => {
  h = await startHarness({ env: { VORXOS_WEBHOOK_SECRET: SECRET } });
  provider = h.app.get(FakeEmailIntakeProvider);
  firm = await h.fixtures.firm('Biro Marić');
  sp1 = await h.fixtures.sp(firm, 'SP Jedan');
  sp2 = await h.fixtures.sp(firm, 'SP Dva');
  await h.fixtures.member(firm, 'owner@m.test', 'OWNER');
  const accId = await h.fixtures.member(firm, 'acc@m.test', 'ACCOUNTANT');
  await h.fixtures.assign(firm, sp1, accId);
  await h.fixtures.spUser(firm, sp1, 'sp@m.test');
  otherFirm = await h.fixtures.firm('Drugi Biro');
  await h.fixtures.member(otherFirm, 'other@m.test', 'OWNER');
  [owner, acc, spUser, other] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@m.test');
  await acc.signIn('acc@m.test');
  await spUser.signIn('sp@m.test');
  await other.signIn('other@m.test');
  address = (await owner.call('GET', '/firm/email-intake')).body.address;
  otherAddress = (await other.call('GET', '/firm/email-intake')).body.address;
});
afterAll(async () => { await h?.stop(); });

describe('the VorxOS email webhook', () => {
  it('rejects a bad signature and a malformed event, and drops mail for unknown addresses', async () => {
    expect((await post(event('EMAIL_HELD', { from: 'x@y.ba' }), { signed: false })).statusCode).toBe(401);
    expect((await post({ type: 'EMAIL_HELD' })).statusCode).toBe(400);
    const unknown = await post(event('EMAIL_HELD', { from: 'x@y.ba', inbox: 'nepostojeci@in.example.test' }));
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json()).toMatchObject({ status: 'unknown_inbox' });
    expect((await listAll()).length).toBe(0);
  });

  it('is 503 without the secret', async () => {
    const h2 = await startHarness();
    try {
      const res = await h2.fastify.inject({ method: 'POST', url: '/api/webhooks/vorxos/email', payload: '{}', headers: { 'content-type': 'application/json' } });
      expect(res.statusCode).toBe(503);
    } finally { await h2.stop(); }
  });

  it('records a held message once, however often it is delivered (AC-25.2)', async () => {
    const ev = event('EMAIL_HELD', { from: 'Nepoznat@Firma.BA', reason: 'UNVERIFIED_SENDER', files: ['a.pdf', 'b.png'] });
    expect((await post(ev)).json()).toMatchObject({ status: 'applied' });
    expect((await post(ev)).json()).toMatchObject({ status: 'duplicate' });
    const rows = await byFrom('nepoznat@firma.ba');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'HELD', reason: 'UNVERIFIED_SENDER', file_names: 'a.pdf, b.png' });
    expect((await owner.call('GET', '/firm/email-messages/waiting')).body).toEqual({ held: 1 });
    expect((await owner.call('GET', '/firm/email-intake')).body.last_received_at).not.toBeNull();
    await owner.call('POST', `/firm/email-messages/${rows[0]!.id}/decline`);
  });

  it('tells the owner once an hour that mail is waiting', async () => {
    await post(event('EMAIL_HELD', { from: 'prvi@nepoznat.ba', reason: 'UNVERIFIED_SENDER' }));
    await post(event('EMAIL_HELD', { from: 'drugi@nepoznat.ba', reason: 'UNVERIFIED_SENDER' }));
    await new Promise((r) => setTimeout(r, 200));
    const n = await sys((tx) => tx.execute(sql`SELECT count(*)::int AS n FROM notification WHERE firm_id = ${firm} AND type = 'email_held' AND channel = 'IN_APP'`));
    expect((n.rows[0] as { n: number }).n).toBe(1);
    for (const m of await listAll()) if (m.status === 'HELD') await owner.call('POST', `/firm/email-messages/${m.id}/decline`);
  });
});

describe('held mail from an unknown sender', () => {
  it('is held, creates nothing, then approve once imports it and does not add a sender', async () => {
    await arrive('ana@primjernet.ba');
    const [msg] = await byFrom('ana@primjernet.ba');
    expect(msg).toMatchObject({ status: 'HELD', reason: 'UNVERIFIED_SENDER' });
    const res = await acc.call('POST', `/firm/email-messages/${msg!.id}/approve-once`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'IMPORTED' });
    expect(provider.decisions.at(-1)).toMatchObject({ decision: 'APPROVE' });
    expect((await owner.call('GET', '/firm/email-intake')).body.senders).toEqual([]);
    // Once: the next mail from the same address is held again.
    await arrive('ana@primjernet.ba');
    expect((await byFrom('ana@primjernet.ba')).map((m) => m.status).sort()).toEqual(['HELD', 'IMPORTED']);
    // A decided message cannot be decided again.
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-once`)).status).toBe(409);
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/decline`)).status).toBe(409);
  });

  it('approve and add: the next mail from that sender imports without holding (AC-25.2)', async () => {
    await arrive('petar@banka.ba');
    const [msg] = await byFrom('petar@banka.ba');
    const res = await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'EMAIL', sp_id: sp1 });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('IMPORTED');
    const senders = (await owner.call('GET', '/firm/email-intake')).body.senders;
    expect(senders).toMatchObject([{ kind: 'EMAIL', value: 'petar@banka.ba', sp_id: sp1 }]);
    await arrive('petar@banka.ba');
    expect((await byFrom('petar@banka.ba')).map((m) => m.status)).toEqual(['IMPORTED', 'IMPORTED']);
  });

  it('approve and add a domain rule, refused for public mail domains', async () => {
    await arrive('x@gmail.com');
    const [pub] = await byFrom('x@gmail.com');
    const refused = await owner.call('POST', `/firm/email-messages/${pub!.id}/approve-and-add`, { kind: 'DOMAIN' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.field_errors.kind).toBe('email_intake.err_public_domain');
    expect((await byFrom('x@gmail.com'))[0]!.status).toBe('HELD');
    expect((await owner.call('POST', `/firm/email-messages/${pub!.id}/approve-and-add`, { kind: 'EMAIL' })).status).toBe(200);

    await arrive('a@primjernet.ba');
    const [msg] = await byFrom('a@primjernet.ba');
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'DOMAIN' })).status).toBe(200);
    await arrive('someone.else@primjernet.ba');
    expect((await byFrom('someone.else@primjernet.ba'))[0]!.status).toBe('IMPORTED');
  });

  it('an accountant binds a sender only to an assigned SP; a sender already listed is not added twice', async () => {
    await arrive('sara@klijent.ba');
    const [msg] = await byFrom('sara@klijent.ba');
    expect((await acc.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'EMAIL', sp_id: sp2 })).status).toBe(403);
    expect((await byFrom('sara@klijent.ba'))[0]!.status).toBe('HELD');
    expect((await acc.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'EMAIL', sp_id: sp1 })).status).toBe(200);
    await owner.call('POST', '/firm/email-senders', { kind: 'EMAIL', value: 'dupla@klijent.ba' });
    await post(event('EMAIL_HELD', { from: 'dupla@klijent.ba', reason: 'NOT_PROVEN' }));
    const [dup] = await byFrom('dupla@klijent.ba');
    expect(dup).toMatchObject({ status: 'HELD', reason: 'NOT_PROVEN' });
    expect((await owner.call('POST', `/firm/email-messages/${dup!.id}/approve-and-add`, { kind: 'EMAIL' })).status).toBe(200);
    const rules = (await owner.call('GET', '/firm/email-intake')).body.senders.filter((s: { value: string }) => s.value === 'dupla@klijent.ba');
    expect(rules).toHaveLength(1);
  });

  it('decline keeps the message in the log as declined', async () => {
    await arrive('spam@reklame.ba');
    const [msg] = await byFrom('spam@reklame.ba');
    const res = await owner.call('POST', `/firm/email-messages/${msg!.id}/decline`);
    expect(res.body).toMatchObject({ status: 'DECLINED', reason: 'UNVERIFIED_SENDER' });
    expect(provider.decisions.at(-1)).toMatchObject({ decision: 'DECLINE' });
    expect((await owner.call('GET', '/firm/email-intake')).body.senders.map((s: { value: string }) => s.value)).not.toContain('spam@reklame.ba');
    await arrive('spam@reklame.ba');
    expect((await byFrom('spam@reklame.ba')).map((m) => m.status).sort()).toEqual(['DECLINED', 'HELD']);
  });

  it('decline and block: future mail is declined without being held', async () => {
    await arrive('loser@prevara.ba');
    const [msg] = await byFrom('loser@prevara.ba');
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/decline-and-block`)).body.status).toBe('DECLINED');
    expect((await owner.call('GET', '/firm/email-intake')).body.senders).toContainEqual(expect.objectContaining({ kind: 'BLOCK', value: 'loser@prevara.ba' }));
    await arrive('loser@prevara.ba');
    const all = await byFrom('loser@prevara.ba');
    expect(all.map((m) => m.status)).toEqual(['DECLINED', 'DECLINED']);
    expect(all.map((m) => m.reason).sort()).toEqual(['BLOCKED', 'UNVERIFIED_SENDER']);
  });

  it('keeps the message held when the provider refuses the decision', async () => {
    await arrive('kasni@kasni.ba');
    const [msg] = await byFrom('kasni@kasni.ba');
    provider.failDecisionWith = 'provider down';
    const res = await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'EMAIL' });
    provider.failDecisionWith = null;
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await byFrom('kasni@kasni.ba'))[0]!.status).toBe('HELD');
    expect((await owner.call('GET', '/firm/email-intake')).body.senders.map((s: { value: string }) => s.value)).not.toContain('kasni@kasni.ba');
  });

  it('lets the provider settle a held message and never moves a decided one back', async () => {
    const ev = event('EMAIL_HELD', { from: 'obrada@banka.ba', reason: 'UNVERIFIED_SENDER' });
    await post(ev);
    await post({ ...ev, type: 'EMAIL_REJECTED', message: { ...ev.message, reason: 'VIRUS' } });
    expect((await byFrom('obrada@banka.ba'))[0]).toMatchObject({ status: 'REJECTED', reason: 'VIRUS' });
    await post(ev);
    expect((await byFrom('obrada@banka.ba'))[0]!.status).toBe('REJECTED');
  });

  it('filters the list, and the waiting count follows', async () => {
    const held = await listAll(owner, { and: [{ status: { in: ['HELD'] } }] });
    expect(held.every((m) => m.status === 'HELD')).toBe(true);
    expect((await owner.call('GET', '/firm/email-messages/waiting')).body.held).toBe(held.length);
  });
});

describe('who may see and decide', () => {
  it('keeps other firms and SP users out', async () => {
    await post(event('EMAIL_HELD', { from: 'tuđi@pošta.ba', reason: 'UNVERIFIED_SENDER', inbox: otherAddress }));
    const mine = await listAll(owner);
    expect(mine.map((m) => m.from_address)).not.toContain('tuđi@pošta.ba');
    const theirs = await listAll(other);
    expect(theirs.map((m) => m.from_address)).toContain('tuđi@pošta.ba');
    const foreign = theirs.find((m) => m.from_address === 'tuđi@pošta.ba')!;
    expect((await owner.call('POST', `/firm/email-messages/${foreign.id}/approve-once`)).status).toBe(404);
    expect((await spUser.call('POST', '/firm/email-messages/query', { first: 10 })).status).toBe(403);
    expect((await spUser.call('GET', '/firm/email-messages/waiting')).status).toBe(403);
    expect((await spUser.call('POST', `/firm/email-messages/${foreign.id}/approve-once`)).status).toBe(403);
  });

  it('audits every decision', async () => {
    const rows = (await sys((tx) => tx.execute(sql`SELECT action, count(*)::int AS n FROM audit_event WHERE firm_id = ${firm} AND action LIKE 'email_message.%' GROUP BY action`))).rows as { action: string; n: number }[];
    const n = Object.fromEntries(rows.map((r) => [r.action, r.n]));
    expect(n['email_message.approved']).toBeGreaterThanOrEqual(5);
    expect(n['email_message.declined']).toBeGreaterThanOrEqual(3);
  });
});
