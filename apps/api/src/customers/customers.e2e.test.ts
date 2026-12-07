import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';

let h: Harness;
let firmA: string, firmB: string;
let spA1: string, spA2: string, spB1: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;

const domestic = (name: string, taxId = '4400000000001', extra: Record<string, unknown> = {}) => ({
  name, type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: taxId, address: 'Ulica 1', city: 'Banja Luka', ...extra,
});

beforeAll(async () => {
  h = await startHarness();
  firmA = await h.fixtures.firm('Biro A');
  firmB = await h.fixtures.firm('Biro B');
  spA1 = await h.fixtures.sp(firmA, 'SP A1');
  spA2 = await h.fixtures.sp(firmA, 'SP A2');
  spB1 = await h.fixtures.sp(firmB, 'SP B1');
  await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  const acc = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, spA1, acc);
  await h.fixtures.member(firmB, 'other@b.test', 'OWNER');
  await h.fixtures.spUser(firmA, spA1, 'sp@a.test');
  [owner, accountant, spUser, other] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@a.test');
  await accountant.signIn('acc@a.test');
  await spUser.signIn('sp@a.test');
  await other.signIn('other@b.test');
});
afterAll(async () => { await h?.stop(); });

const list = (c: typeof owner, spId: string, body: Record<string, unknown> = {}) => c.call('POST', `/sp/${spId}/customers/query`, { first: 50, ...body });
const create = (c: typeof owner, spId: string, body: Record<string, unknown>) => c.call('POST', `/sp/${spId}/customers`, body);

describe('authentication and access', () => {
  it('rejects a request without a session with the error envelope', async () => {
    const res = await h.client().call('POST', `/sp/${spA1}/customers/query`, { first: 10 });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({ code: 'UNAUTHENTICATED', message_key: 'errors.UNAUTHENTICATED' });
    expect(res.body.error.request_id).toBeTruthy();
  });

  it('rejects wrong credentials without saying which part was wrong', async () => {
    const res = await h.client().call('POST', '/auth/sign-in', { email: 'owner@a.test', password: 'nope-nope-nope' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('me lists the contexts of the user', async () => {
    const res = await owner.call('GET', '/me');
    expect(res.status).toBe(200);
    expect(res.body.contexts).toEqual([{ firm_id: firmA, firm_name: 'Biro A', role: 'OWNER', sp_id: null }]);
    expect(res.body.active.firm_id).toBe(firmA);
  });

  it('an owner works in every SP of the firm; an accountant only in assigned ones', async () => {
    expect((await list(owner, spA2)).status).toBe(200);
    expect((await list(accountant, spA1)).status).toBe(200);
    expect((await list(accountant, spA2)).status).toBe(403);
  });

  it('another firm gets 404, so existence is not leaked', async () => {
    expect((await list(other, spA1)).status).toBe(404);
    expect((await list(owner, spB1)).status).toBe(404);
  });

  it('an SP user works in their own SP only', async () => {
    expect((await list(spUser, spA1)).status).toBe(200);
    expect((await list(spUser, spA2)).status).toBe(404);
  });

  it('refuses a mutating request from a foreign origin (CSRF)', async () => {
    const res = await owner.call('POST', `/sp/${spA1}/customers/query`, { first: 1 }, { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('signing out ends the session', async () => {
    const c = h.client();
    await c.signIn('other@b.test');
    expect((await c.call('GET', '/me')).status).toBe(200);
    expect((await c.call('POST', '/auth/sign-out')).status).toBe(200);
    expect((await c.call('GET', '/me')).status).toBe(401);
  });
});

describe('customers: create and validate', () => {
  it('AC-16.1: a customer from another country becomes FOREIGN with EUR and English documents', async () => {
    const res = await create(owner, spA1, { name: 'Acme GmbH', type: 'DOMESTIC_COMPANY', country: 'de', address: 'Hauptstr. 1', city: 'Berlin' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'FOREIGN', country: 'DE', default_currency: 'EUR', document_language: 'en', number_format: 'EN', archived: false, version: 1, missing: [] });
  });

  it('a domestic company needs a JIB, address and city; errors are message keys per field', async () => {
    const res = await create(owner, spA1, { name: 'Bez JIB-a', type: 'DOMESTIC_COMPANY', country: 'BA' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.field_errors).toMatchObject({ tax_id: 'common.required', address: 'common.required', city: 'common.required' });
    const bad = await create(owner, spA1, domestic('Loš JIB', '12345'));
    expect(bad.body.error.field_errors.tax_id).toBe('customer_form.err_jib');
  });

  it('a private person needs only a name', async () => {
    const res = await create(owner, spA1, { name: 'Marko Marković', type: 'DOMESTIC_PERSON', country: 'BA' });
    expect(res.status).toBe(201);
    expect(res.body.default_currency).toBeNull();
    expect(res.body.document_language).toBe('ba');
  });

  it('R-16.2: the same tax id warns, and can be confirmed', async () => {
    expect((await create(owner, spA1, domestic('Drina Trade d.o.o.', '4400000000010'))).status).toBe(201);
    const dup = await create(owner, spA1, domestic('Neko drugo ime', '4400000000010'));
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CUSTOMER_DUPLICATE');
    expect(dup.body.error.params.name).toBe('Drina Trade d.o.o.');
    expect((await create(owner, spA1, domestic('Neko drugo ime', '4400000000010', { allow_duplicate: true }))).status).toBe(201);
  });

  it('R-16.2: the same normalized name and country warns ("Željko" = "zeljko")', async () => {
    expect((await create(owner, spA1, domestic('Željko Trade', '4400000000020'))).status).toBe(201);
    const dup = await create(owner, spA1, domestic('  ZELJKO  trade ', '4400000000021'));
    expect(dup.status).toBe(409);
  });

  it('the same tax id in another SP is not a duplicate', async () => {
    expect((await create(owner, spA2, domestic('Drina Trade d.o.o.', '4400000000010'))).status).toBe(201);
  });

  it('writes an audit event in the same transaction', async () => {
    const res = await create(owner, spA1, domestic('Audit Kupac', '4400000000030'));
    const rows = await h.t.db.runCrossFirm('test read', (tx) => tx.select().from(schema.auditEvent));
    const event = rows.find((r) => r.entityId === res.body.id);
    expect(event).toMatchObject({ action: 'customer.created', entity: 'customer', firmId: firmA, spId: spA1, actorType: 'member', source: 'api' });
    expect((event!.after as { name: string }).name).toBe('Audit Kupac');
  });

  it('records the SP user as the actor', async () => {
    const res = await create(spUser, spA1, domestic('Od SP-a', '4400000000031'));
    const rows = await h.t.db.runCrossFirm('test read', (tx) => tx.select().from(schema.auditEvent));
    expect(rows.find((r) => r.entityId === res.body.id)?.actorType).toBe('sp_user');
  });
});

describe('customers: update, archive, delete', () => {
  it('updates with the expected version and rejects a stale one with the current state', async () => {
    const made = (await create(owner, spA1, domestic('Verzija d.o.o.', '4400000000040'))).body;
    const edit = { ...domestic('Verzija novo d.o.o.', '4400000000040'), expected_version: made.version };
    const ok = await owner.call('PUT', `/sp/${spA1}/customers/${made.id}`, edit);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ name: 'Verzija novo d.o.o.', version: 2 });
    const stale = await owner.call('PUT', `/sp/${spA1}/customers/${made.id}`, edit);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    expect(stale.body.error.params.current.version).toBe(2);
  });

  it('archives and restores; archived customers leave the default list', async () => {
    const made = (await create(owner, spA2, domestic('Za arhivu', '4400000000050'))).body;
    const arch = await owner.call('POST', `/sp/${spA2}/customers/${made.id}/archive`, { expected_version: made.version });
    expect(arch.body).toMatchObject({ archived: true, version: 2 });
    const normal = await list(owner, spA2);
    expect(normal.body.items.map((i: any) => i.name)).not.toContain('Za arhivu');
    const archived = await list(owner, spA2, { filter: { and: [{ archived: { eq: true } }] } });
    expect(archived.body.items.map((i: any) => i.name)).toEqual(['Za arhivu']);
    const back = await owner.call('POST', `/sp/${spA2}/customers/${made.id}/unarchive`, { expected_version: 2 });
    expect(back.body.archived).toBe(false);
  });

  it('deletes a customer without invoices', async () => {
    const made = (await create(owner, spA2, domestic('Za brisanje', '4400000000060'))).body;
    expect((await owner.call('DELETE', `/sp/${spA2}/customers/${made.id}`)).status).toBe(200);
    expect((await owner.call('GET', `/sp/${spA2}/customers/${made.id}`)).status).toBe(404);
  });

  it('cannot read a customer through another SP path', async () => {
    const made = (await create(owner, spA1, domestic('Samo moj', '4400000000070'))).body;
    expect((await owner.call('GET', `/sp/${spA2}/customers/${made.id}`)).status).toBe(404);
  });
});

describe('customers: list', () => {
  beforeAll(async () => {
    const names = ['Alfa', 'Beta', 'Čačak Trans', 'Delta', 'Epsilon', 'Željko Šuma'];
    for (const [i, n] of names.entries()) {
      await create(owner, spA2, domestic(`ZZ ${n}`, `45000000000${String(i).padStart(2, '0')}`, { city: i % 2 === 0 ? 'Doboj' : 'Prijedor' }));
    }
  });

  const names = (r: any) => r.body.items.map((i: any) => i.name as string);

  it('sorts, pages with an opaque keyset cursor, and reports the total', async () => {
    const sort = [{ field: 'name', direction: 'asc' }];
    const search = 'ZZ ';
    const p1 = await list(owner, spA2, { first: 4, sort, search, include_total: true });
    expect(names(p1)).toEqual(['ZZ Alfa', 'ZZ Beta', 'ZZ Čačak Trans', 'ZZ Delta']);
    expect(p1.body.page_info.has_next).toBe(true);
    expect(p1.body.total).toBe(6);
    const p2 = await list(owner, spA2, { first: 4, sort, search, after: p1.body.page_info.end_cursor });
    expect(names(p2)).toEqual(['ZZ Epsilon', 'ZZ Željko Šuma']);
    expect(p2.body.page_info).toEqual({ has_next: false, end_cursor: null });
  });

  it('sorts descending across pages without repeating or skipping rows', async () => {
    const sort = [{ field: 'city', direction: 'desc' }, { field: 'name', direction: 'desc' }];
    const all = names(await list(owner, spA2, { first: 50, sort, search: 'zz' }));
    expect(all).toHaveLength(6);
    const seen: string[] = [];
    let after: string | undefined;
    do {
      const r = await list(owner, spA2, { first: 2, sort, search: 'zz', ...(after ? { after } : {}) });
      seen.push(...names(r));
      after = r.body.page_info.end_cursor ?? undefined;
    } while (after);
    expect(seen).toEqual(all);
    // Prijedor (odd positions) sorts before Doboj when the city is descending.
    expect(new Set(seen.slice(0, 3))).toEqual(new Set(['ZZ Beta', 'ZZ Delta', 'ZZ Željko Šuma']));
  });

  it('searches without caring about case or accents (c finds Č, zeljko finds Željko)', async () => {
    expect(names(await list(owner, spA2, { search: 'cacak' }))).toEqual(['ZZ Čačak Trans']);
    expect(names(await list(owner, spA2, { search: 'ZELJKO' }))).toEqual(['ZZ Željko Šuma']);
  });

  it('filters with chips ANDed, and with a match-any group', async () => {
    const and = await list(owner, spA2, { search: 'zz', filter: { and: [{ city: { eq: 'Doboj' } }, { name: { starts: 'zz a' } }] } });
    expect(names(and)).toEqual(['ZZ Alfa']);
    const any = await list(owner, spA2, { search: 'zz', filter: { and: [{ any: [{ name: { eq: 'ZZ Beta' } }, { name: { contains: 'delta' } }] }] } });
    expect(names(any).sort()).toEqual(['ZZ Beta', 'ZZ Delta']);
  });

  it('rejects unknown fields, bad operators and values instead of building SQL from them', async () => {
    const bad = [
      { and: [{ 'name; DROP TABLE customer': { eq: 'x' } }] },
      { and: [{ name: { gt: 'x' } }] },
      { and: [{ invoices_count: { eq: 'abc' } }] },
      { and: [{ last_invoice_at: { eq: 'yesterday' } }] },
    ];
    for (const filter of bad) {
      const res = await list(owner, spA2, { filter });
      expect(res.status, JSON.stringify(filter)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect((await list(owner, spA2, { sort: [{ field: 'notes', direction: 'asc' }] })).status).toBe(400);
    expect((await list(owner, spA2, { after: 'garbage' })).status).toBe(400);
  });

  it('treats LIKE wildcards in search as plain text', async () => {
    expect(names(await list(owner, spA2, { search: '%' }))).toEqual([]);
  });

  it('computes aggregates over all matching rows, money per currency', async () => {
    const res = await list(owner, spA2, { first: 1, search: 'zz', aggregates: { invoices_count: 'sum', open_amount: 'sum' } });
    expect(res.body.items).toHaveLength(1);
    expect(res.body.aggregates).toEqual({ invoices_count: '0', open_amount: { BAM: '0.00' } });
  });

  it('never returns another SP or firm rows', async () => {
    expect(names(await list(owner, spA1, { search: 'zz' }))).toEqual([]);
  });
});
