import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { EmailIntakeService } from './email-intake.service';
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
    expect(first).toMatchObject({ alias: 'biro-maric', address: 'biro-maric@in.example.test' });
    expect(first).toMatchObject({ state: 'WAITING', missing: [], sync_state: 'SYNCED', auto_scan: true, paused: false, senders: [] });
    expect((await owner.call('GET', '/firm/email-intake')).body.address).toBe(first.address);
    expect((await other.call('GET', '/firm/email-intake')).body.alias).toBe('drugi-biro');
  });

  it('gives a second firm with the same name a free alias instead of failing', async () => {
    const f = await h.fixtures.firm('Biro Marić');
    await h.fixtures.member(f, 'twin@e.test', 'OWNER');
    const twin = h.client();
    await twin.signIn('twin@e.test');
    const alias = (await twin.call('GET', '/firm/email-intake')).body.alias as string;
    expect(alias).toMatch(/^biro-maric-\d{2,4}$/);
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

  it('only the owner pauses, switches auto-scan and changes the alias', async () => {
    expect((await acc.call('PATCH', '/firm/email-intake', { paused: true })).status).toBe(403);
        const paused = await owner.call('PATCH', '/firm/email-intake', { paused: true, auto_scan: false });
    expect(paused.body).toMatchObject({ state: 'PAUSED', paused: true, auto_scan: false });
    expect((await owner.call('PATCH', '/firm/email-intake', { paused: false })).body.state).toBe('WAITING');
    const set = await owner.call('PUT', '/firm/email-intake/alias', { alias: ' LesCesen ' });
    expect(set.body).toMatchObject({ alias: 'lescesen', address: 'lescesen@in.example.test', sync_state: 'SYNCED' });
  });

  it('refuses bad, reserved and taken aliases, and only for the owner', async () => {
    const bad = await owner.call('PUT', '/firm/email-intake/alias', { alias: 'a--b' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.field_errors.alias).toBe('email_intake.err_alias_format');
    expect((await owner.call('PUT', '/firm/email-intake/alias', { alias: 'info' })).body.error.field_errors.alias).toBe('email_intake.err_alias_reserved');
    expect((await owner.call('PUT', '/firm/email-intake/alias', { alias: 'x' })).status).toBe(400);
    const taken = await owner.call('PUT', '/firm/email-intake/alias', { alias: 'drugi-biro' });
    expect(taken.status).toBe(400);
    expect(taken.body.error.field_errors.alias).toBe('email_intake.err_alias_taken');
    expect((await acc.call('PUT', '/firm/email-intake/alias', { alias: 'racunovodja' })).status).toBe(403);
    // A failed change leaves the address as it was, and the request's transaction usable.
    expect((await owner.call('GET', '/firm/email-intake')).body.alias).toBe('lescesen');
  });

  it('checks an alias while the owner types: format, reserved, other firms, the provider, with free suggestions', async () => {
    const check = async (alias: string, c = owner) => (await c.call('POST', '/firm/email-intake/alias-check', { alias })).body;
    expect(await check('Lescesen')).toMatchObject({ alias: 'lescesen', available: true, current: true, reason: null, suggestions: [] });
    expect(await check('slobodan-naziv')).toMatchObject({ available: true, current: false, address: 'slobodan-naziv@in.example.test' });
    expect(await check('a--b')).toMatchObject({ available: false, reason: 'INVALID', suggestions: [] });
    const reserved = await check('info');
    expect(reserved).toMatchObject({ available: false, reason: 'RESERVED' });
    expect(reserved.suggestions).toEqual(['info-2', 'info-3', 'info-4']);
    const otherFirm = await check('drugi-biro');
    expect(otherFirm).toMatchObject({ available: false, reason: 'TAKEN' });
    expect(otherFirm.suggestions[0]).toBe('drugi-biro-2');
    // Another VorxOS customer has it: the provider says so, and its own suggestions come first.
    const provider = h.app.get(FakeEmailIntakeProvider);
    provider.takenElsewhere.add('andrey');
    const elsewhere = await check('andrey');
    expect(elsewhere).toMatchObject({ available: false, reason: 'TAKEN' });
    expect(elsewhere.suggestions).toEqual(['andrey-2', 'andrey-3', 'andrey-4']);
    expect((await acc.call('POST', '/firm/email-intake/alias-check', { alias: 'andrey' })).status).toBe(403);
  });

  it('refuses on save an alias the provider says is taken, with suggestions, and changes nothing', async () => {
    const res = await owner.call('PUT', '/firm/email-intake/alias', { alias: 'andrey' });
    expect(res.status).toBe(400);
    expect(res.body.error.field_errors.alias).toBe('email_intake.err_alias_taken');
    expect(res.body.error.params.suggestions).toEqual(['andrey-2', 'andrey-3', 'andrey-4']);
    expect((await owner.call('GET', '/firm/email-intake')).body).toMatchObject({ alias: 'lescesen', sync_state: 'SYNCED' });
    expect((await owner.call('PUT', '/firm/email-intake/alias', { alias: 'andrey-2' })).body).toMatchObject({ alias: 'andrey-2', address: 'andrey-2@in.example.test', sync_state: 'SYNCED' });
    expect((await owner.call('PUT', '/firm/email-intake/alias', { alias: 'lescesen' })).body.alias).toBe('lescesen');
  });

  it('takes a free suggestion when a new firm\'s generated alias is taken at the provider', async () => {
    h.app.get(FakeEmailIntakeProvider).takenElsewhere.add('treci-biro');
    const f = await h.fixtures.firm('Treći Biro');
    await h.fixtures.member(f, 'treci@e.test', 'OWNER');
    const c = h.client();
    await c.signIn('treci@e.test');
    expect((await c.call('GET', '/firm/email-intake')).body).toMatchObject({ alias: 'treci-biro-2', sync_state: 'SYNCED' });
  });

  it('gives a firm from before the connection its inbox in the background, with its senders and pause', async () => {
    const provider = h.app.get(FakeEmailIntakeProvider);
    const f = await h.fixtures.firm('Stari Biro');
    await h.fixtures.member(f, 'stari@e.test', 'OWNER');
    const c = h.client();
    await c.signIn('stari@e.test');
    await c.call('POST', '/firm/email-senders', { kind: 'EMAIL', value: 'izvodi@banka.ba' });
    await c.call('POST', '/firm/email-senders', { kind: 'BLOCK', value: 'spam.ba' });
    await c.call('PATCH', '/firm/email-intake', { paused: true });
    // As the stand-in left it: marked synced, no inbox at the provider, nothing pushed.
    await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`UPDATE email_intake SET sync_state = 'SYNCED', vorxos_inbox_id = NULL, vorxos_group_id = NULL WHERE firm_id = ${f}`));
    provider.rules.delete(f);
    provider.paused.delete(f);
    expect(await h.app.get(EmailIntakeService).provisionPending()).toBeGreaterThanOrEqual(1);
    const row = (await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT vorxos_inbox_id, sync_state FROM email_intake WHERE firm_id = ${f}`))).rows[0];
    expect(row).toMatchObject({ vorxos_inbox_id: `fake-inbox-${f}`, sync_state: 'SYNCED' });
    expect(provider.rules.get(f)).toEqual([expect.objectContaining({ kind: 'EMAIL', value: 'izvodi@banka.ba' })]);
    expect(provider.paused.get(f)).toBe(true);
    // Nothing left to do on the next pass for this firm.
    await h.app.get(EmailIntakeService).provisionPending();
    expect(provider.rules.get(f)).toHaveLength(1);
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
    const failed = (await owner.call('PUT', '/firm/email-intake/alias', { alias: 'lescesen-novi' })).body;
    expect(failed).toMatchObject({ state: 'NOT_READY', sync_state: 'FAILED' });
    expect(failed.missing).toContain('SYNC');
    provider.failWith = null;
    expect((await owner.call('GET', '/firm/email-intake')).body).toMatchObject({ sync_state: 'SYNCED', state: 'WAITING' });
  });
});
