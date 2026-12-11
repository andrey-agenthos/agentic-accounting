import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';

let h: Harness;
let owner: ReturnType<Harness['client']>;
let spId: string;

beforeAll(async () => {
  h = await startHarness();
  const firm = await h.fixtures.firm('Biro A');
  await h.fixtures.subscribe(firm);
  spId = await h.fixtures.sp(firm, 'SP A1');
  await h.fixtures.member(firm, 'owner@a.test', 'OWNER');
  owner = h.client();
  await owner.signIn('owner@a.test');
});
afterAll(async () => { await h?.stop(); });

describe('locations', () => {
  it('returns only the live tree: Republika Srpska, the default; the Federation and its cantons are hidden', async () => {
    const res = await owner.call('GET', '/locations');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ name: 'Republika Srpska', kind: 'ENTITY', parent_id: null, is_default: true });
    expect(res.body[0].public_revenue_accounts).toHaveLength(8);
  });

  it('lists the 63 RS municipalities with their 3-digit codes, by name', async () => {
    const res = await owner.call('GET', '/municipalities');
    expect(res.body).toHaveLength(63);
    expect(res.body.every((m: { code: string }) => /^\d{3}$/.test(m.code))).toBe(true);
    expect(res.body.find((m: { name: string }) => m.name === 'Banja Luka')).toMatchObject({ code: '002' });
  });

  it('an SP picks a municipality: the id is stored and the form text becomes "code name"; free text detaches it', async () => {
    const list = (await owner.call('GET', '/municipalities')).body as Array<{ id: string; code: string; name: string }>;
    const bl = list.find((m) => m.name === 'Banja Luka')!;
    const sp = (await owner.call('GET', `/sp/${spId}`)).body;
    const picked = await owner.call('PATCH', `/sp/${spId}`, { expected_version: sp.version, municipality_id: bl.id });
    expect(picked.body).toMatchObject({ municipality_id: bl.id, municipality: `${bl.code} Banja Luka` });
    const free = await owner.call('PATCH', `/sp/${spId}`, { expected_version: picked.body.version, municipality: 'Negdje' });
    expect(free.body).toMatchObject({ municipality_id: null, municipality: 'Negdje' });
  });

  it('refuses a hidden municipality (a Federation one) and an unknown id', async () => {
    const hidden = (await h.t.db.runCrossFirm('test fixture', (tx) => tx.execute(sql`SELECT id FROM municipality WHERE deleted_at IS NOT NULL LIMIT 1`))).rows[0] as { id: string };
    const sp = (await owner.call('GET', `/sp/${spId}`)).body;
    for (const id of [hidden.id, '00000000-0000-4000-8000-000000000000']) {
      const res = await owner.call('PATCH', `/sp/${spId}`, { expected_version: sp.version, municipality_id: id });
      expect(res.status).toBe(400);
      expect(res.body.error.field_errors).toMatchObject({ municipality_id: 'common.required' });
    }
  });
});
