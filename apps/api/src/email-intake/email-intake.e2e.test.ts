import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from '../test/harness';
import { FakeEmailIntakeProvider } from './ports';

let h: Harness;
let sp1: string;
let owner: ReturnType<Harness['client']>, acc: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;

beforeAll(async () => {
  h = await startHarness();
  const firm = await h.fixtures.firm('Biro Marić');
  sp1 = await h.fixtures.sp(firm, 'SP Jedan');
  await h.fixtures.member(firm, 'owner@e.test', 'OWNER');
  const accId = await h.fixtures.member(firm, 'acc@e.test', 'ACCOUNTANT');
  await h.fixtures.assign(firm, sp1, accId);
  await h.fixtures.spUser(firm, sp1, 'sp@e.test');
  const firm2 = await h.fixtures.firm('Drugi Biro');
  await h.fixtures.member(firm2, 'other@e.test', 'OWNER');
  [owner, acc, spUser, other] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@e.test');
  await acc.signIn('acc@e.test');
  await spUser.signIn('sp@e.test');
  await other.signIn('other@e.test');
});
afterAll(async () => { await h?.stop(); });

describe('email intake (business 25.2, 25.3, 25.7)', () => {
  it('creates the firm address on first read and keeps it', async () => {
    const first = (await owner.call('GET', '/firm/email-intake')).body;
    expect(first.address).toMatch(/^biro-maric-[a-hj-km-np-z2-9]{12}@in\.example\.test$/);
    expect(first).toMatchObject({ state: 'NOT_READY', missing: ['SENDER'], sync_state: 'SYNCED', auto_scan: true, paused: false, senders: [] });
    expect((await owner.call('GET', '/firm/email-intake')).body.address).toBe(first.address);
    expect((await other.call('GET', '/firm/email-intake')).body.address).not.toBe(first.address);
  });

  it('adds a verified sender and becomes waiting for the first email', async () => {
    const res = await owner.call('POST', '/firm/email-senders', { kind: 'DOMAIN', value: 'Banka.BA', sp_id: null });
    expect(res.status).toBeLessThan(300);
    expect(res.body.state).toBe('WAITING');
    expect(res.body.missing).toEqual([]);
    expect(res.body.senders).toMatchObject([{ kind: 'DOMAIN', value: 'banka.ba' }]);
  });

  it('refuses public domains, bad addresses and duplicates (R-25.3.2)', async () => {
    const pub = await owner.call('POST', '/firm/email-senders', { kind: 'DOMAIN', value: 'gmail.com' });
    expect(pub.status).toBe(400);
    expect(pub.body.error.field_errors.value).toBe('email_intake.err_public_domain');
    expect((await owner.call('POST', '/firm/email-senders', { kind: 'EMAIL', value: 'nema-at' })).status).toBe(400);
    const dup = await owner.call('POST', '/firm/email-senders', { kind: 'DOMAIN', value: 'banka.ba' });
    expect(dup.body.error.field_errors.value).toBe('email_intake.err_duplicate');
  });

  it('binds a sender to an SP of the firm only', async () => {
    const ok = await acc.call('POST', '/firm/email-senders', { kind: 'EMAIL', value: 'ana@klijent.ba', sp_id: sp1 });
    expect(ok.status).toBeLessThan(300);
    expect(ok.body.senders.find((s: { value: string }) => s.value === 'ana@klijent.ba')).toMatchObject({ sp_id: sp1, sp_name: 'SP Jedan' });
    const foreign = await other.call('POST', '/firm/email-senders', { kind: 'EMAIL', value: 'x@y.ba', sp_id: sp1 });
    expect(foreign.status).toBe(404);
  });

  it('only the owner pauses, switches auto-scan and replaces the address', async () => {
    expect((await acc.call('PATCH', '/firm/email-intake', { paused: true })).status).toBe(403);
    expect((await acc.call('POST', '/firm/email-intake/replace-address')).status).toBe(403);
    const paused = await owner.call('PATCH', '/firm/email-intake', { paused: true, auto_scan: false });
    expect(paused.body).toMatchObject({ state: 'PAUSED', paused: true, auto_scan: false });
    expect((await owner.call('PATCH', '/firm/email-intake', { paused: false })).body.state).toBe('WAITING');
    const before = (await owner.call('GET', '/firm/email-intake')).body.address;
    const replaced = await owner.call('POST', '/firm/email-intake/replace-address');
    expect(replaced.body.address).not.toBe(before);
    expect(replaced.body.address.split('@')[1]).toBe('in.example.test');
  });

  it('removes a sender, and keeps other firms and SP users out', async () => {
    const list = (await owner.call('GET', '/firm/email-intake')).body.senders as { id: string; value: string }[];
    const id = list.find((s) => s.value === 'banka.ba')!.id;
    expect((await other.call('DELETE', `/firm/email-senders/${id}`)).status).toBe(404);
    const res = await owner.call('DELETE', `/firm/email-senders/${id}`);
    expect(res.body.senders.map((s: { value: string }) => s.value)).toEqual(['ana@klijent.ba']);
    expect((await spUser.call('GET', '/firm/email-intake')).status).toBe(403);
  });

  it('shows a failed sync as not ready and recovers on the next read', async () => {
    const provider = h.app.get(FakeEmailIntakeProvider);
    provider.failWith = 'provider down';
    const failed = (await owner.call('POST', '/firm/email-intake/replace-address')).body;
    expect(failed).toMatchObject({ state: 'NOT_READY', sync_state: 'FAILED' });
    expect(failed.missing).toContain('SYNC');
    provider.failWith = null;
    expect((await owner.call('GET', '/firm/email-intake')).body).toMatchObject({ sync_state: 'SYNCED', state: 'WAITING' });
  });
});
