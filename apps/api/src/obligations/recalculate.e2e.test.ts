import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isValidJmbg } from '@sp/contracts';
import { eq, schema } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { monthEnd, previousMonth, todayIso } from './months';

/** Business 8.6: when a month's obligations are calculated: on activation and on demand ("Preračunaj obaveze"). */
let h: Harness;
let firm: string, mine: string, hidden: string, existing: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>;
const M = previousMonth();
const today = todayIso();
let seq = 0;

const jmbg = (() => {
  const head = '010199017000';
  for (let c = 0; c < 10; c++) if (isValidJmbg(head + c)) return head + c;
  throw new Error('no valid JMBG');
})();
const TAX_DATA = { registrationDate: '2020-01-01', activityType: 'PRIMARY', jib: '4400000000001', address: 'Ulica 1', city: 'Banja Luka', phone: '051123456' } as const;
const complete = (jib: string, registration_date: string) => ({
  name: `Obrt ${jib}`, jib, activity_code: '62.01', activity_type: 'PRIMARY', registration_date, municipality: 'Banja Luka', address: 'Ulica 1', city: 'Banja Luka',
  tax_regime: 'SMALL_LUMP_SUM', pdv_status: 'NOT_IN_PDV', owner_name: 'Marko Marković', jmbg, contact_email: 'marko@test.ba', monthly_fee: '50.00', phone: '051123456',
});
const income = (spId: string, postedAt: string, total: string) =>
  h.t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.incomeEntry).values({
    firmId: firm, spId, year: Number(postedAt.slice(0, 4)), entryNumber: ++seq, postedAt, description: 'Prihod', services: total, total, source: 'MANUAL',
  }));
const create = async (jib: string, registration: string) => {
  const res = await owner.call('POST', '/firm/sps', complete(jib, registration));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; version: number };
};
const recalc = (body: Record<string, unknown>, c: typeof owner = owner) => c.call('POST', '/firm/obligations/generate', { month: M, ...body });
const oblOf = async (spId: string) => (await owner.call('POST', `/sp/${spId}/obligations/query`, { month: M })).body.items as { id: string; kind: string; amount: string; status: string; version: number }[];
const kinds = (list: { kind: string }[]) => list.map((o) => o.kind).sort();

beforeAll(async () => {
  h = await startHarness();
  firm = await h.fixtures.firm('Biro Preračun');
  await h.fixtures.subscribe(firm);
  await h.fixtures.member(firm, 'owner@p.test', 'OWNER');
  const accId = await h.fixtures.member(firm, 'acc@p.test', 'ACCOUNTANT');
  [mine, hidden, existing] = [await h.fixtures.sp(firm, 'SP Moj'), await h.fixtures.sp(firm, 'SP Tuđi'), await h.fixtures.sp(firm, 'SP Postojeći')];
  await h.fixtures.assign(firm, mine, accId);
  await h.fixtures.spUser(firm, mine, 'sp@p.test');
  await h.t.db.runCrossFirm('test fixture', async (tx) => {
    for (const [i, id] of [mine, hidden, existing].entries()) await tx.update(schema.sp).set({ status: 'ACTIVE', monthlyFee: '50.00', ownerName: 'Petar', ...TAX_DATA, jib: `440000000090${i}` }).where(eq(schema.sp.id, id));
  });
  for (const id of [mine, hidden, existing]) await income(id, `${M}-10`, '1000.00');
  [owner, accountant, spUser] = [h.client(), h.client(), h.client()];
  await owner.signIn('owner@p.test');
  await accountant.signIn('acc@p.test');
  await spUser.signIn('sp@p.test');
});
afterAll(async () => { await h?.stop(); });

describe('activation calculates the working month (AC-8.6)', () => {
  it('an entrepreneur activated after the 1st shows last month\'s tax, contributions and fee, and the paid tick works', async () => {
    const draft = await create('4400000000101', '2020-01-01');
    await income(draft.id, `${M}-15`, '1000.00');
    expect(await oblOf(draft.id)).toEqual([]);
    const ok = await owner.call('POST', `/sp/${draft.id}/activate`, { expected_version: draft.version });
    expect(ok.body.status).toBe('ACTIVE');
    const list = await oblOf(draft.id);
    expect(kinds(list)).toEqual(['CONTRIBUTIONS', 'INCOME_TAX', 'SERVICE_FEE']);
    expect(list.find((o) => o.kind === 'SERVICE_FEE')!.amount).toBe('50.00');
    const row = (await owner.call('POST', '/firm/overview/query', { first: 100, month: M })).body.items.find((r: { id: string }) => r.id === draft.id);
    expect(Number(row.income_tax)).toBeGreaterThan(0);
    expect(Number(row.contributions)).toBeGreaterThan(0);
    expect(row.service_fee).toBe('50.00');
    const fee = list.find((o) => o.kind === 'SERVICE_FEE')!;
    const paid = await owner.call('POST', `/sp/${draft.id}/obligations/${fee.id}/pay`, { paid_on: today, expected_version: fee.version });
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe('PAID');
  });

  it('calculates nothing when the registration date is after the working month', async () => {
    const draft = await create('4400000000102', today);
    await income(draft.id, `${M}-15`, '1000.00');
    expect((await owner.call('POST', `/sp/${draft.id}/activate`, { expected_version: draft.version })).body.status).toBe('ACTIVE');
    expect(await oblOf(draft.id)).toEqual([]);
  });
});

describe('"Preračunaj obaveze" (AC-8.7)', () => {
  it('creates the missing rows, changes nothing the second time, and leaves paid and waived rows alone', async () => {
    expect(await oblOf(existing)).toEqual([]);
    const first = await recalc({ sp_ids: [existing] });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ created: 3, updated: 0, sps: 1 });
    expect(await recalc({ sp_ids: [existing] }).then((r) => r.body)).toMatchObject({ created: 0, updated: 0, sps: 1 });

    const list = await oblOf(existing);
    const tax = list.find((o) => o.kind === 'INCOME_TAX')!;
    const fee = list.find((o) => o.kind === 'SERVICE_FEE')!;
    expect((await owner.call('POST', `/sp/${existing}/obligations/${tax.id}/pay`, { paid_on: today, expected_version: tax.version })).status).toBe(200);
    expect((await owner.call('POST', `/sp/${existing}/obligations/${fee.id}/waive`, { reason: 'Dogovor', expected_version: fee.version })).status).toBe(200);
    // More income would change the tax; the paid and waived rows keep their amount and state.
    await income(existing, `${M}-20`, '5000.00');
    await h.t.db.runCrossFirm('test fixture', (tx) => tx.update(schema.sp).set({ monthlyFee: '70.00' }).where(eq(schema.sp.id, existing)));
    await recalc({ sp_ids: [existing] });
    const after = await oblOf(existing);
    expect(after.find((o) => o.kind === 'INCOME_TAX')).toMatchObject({ amount: tax.amount, status: 'PAID' });
    expect(after.find((o) => o.kind === 'SERVICE_FEE')).toMatchObject({ amount: fee.amount, status: 'WAIVED' });
  });
});

describe('visibility (AC-8.8)', () => {
  it('an accountant recalculates only assigned entrepreneurs; the others are skipped, not an error', async () => {
    const res = await recalc({ sp_ids: [mine, hidden] }, accountant);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ created: 3, sps: 1 });
    expect(kinds(await oblOf(mine))).toEqual(['CONTRIBUTIONS', 'INCOME_TAX', 'SERVICE_FEE']);
    expect(await oblOf(hidden)).toEqual([]);
  });

  it('an accountant with only hidden ids calculates nothing; an SP user may not recalculate', async () => {
    expect((await recalc({ sp_ids: [hidden] }, accountant)).body).toMatchObject({ created: 0, updated: 0, sps: 0 });
    expect(await oblOf(hidden)).toEqual([]);
    expect((await recalc({ sp_ids: [mine] }, spUser)).status).toBe(403);
  });

  it('an owner recalculates any of the firm\'s entrepreneurs', async () => {
    expect((await recalc({ sp_ids: [hidden] })).body).toMatchObject({ created: 3, sps: 1 });
  });
});
