import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@sp/db';
import { StatementProcessor } from '../statements/processing/statement-processor';
import { StatementPurger } from '../statements/processing/statement-purger';
import { startHarness, type Harness } from '../test/harness';

/** Deleting an SP bank account (business 19.3): only live use keeps it, and the refusal says what uses it. */
let h: Harness;
let firm: string;
let owner: ReturnType<Harness['client']>;
const PRINTED = '555-000-0012345-67';

const pdf = (no: string, account: string, currency: string) => Buffer.from(`%PDF-1.4\n%${no}\n%FAKE-STATEMENTS${JSON.stringify([{
  bank_name: 'Nova banka', account_number: account, iban: null, statement_number: no, period_from: '2026-10-01', period_to: '2026-10-31', currency,
  opening_balance: '100.00', closing_balance: '150.00', total_in: '50.00', total_out: '0.00', warnings: [],
  lines: [{ posted_at: '2026-10-05', amount: '50.00', counterparty_name: 'Kupac', description: `Uplata ${no}`, bank_reference: `BR-${no}` }],
}])}`);

/** Uploads one statement and runs the worker; the account comes from the statement, as in production. */
async function importStatement(sp: string, no: string, account = PRINTED, currency = 'BAM'): Promise<void> {
  const bytes = pdf(no, account, currency);
  const urls = await owner.call('POST', `/sp/${sp}/statements/upload-urls`, { files: [{ file_name: `${no}.pdf`, size_bytes: bytes.byteLength }] });
  await h.fastify.inject({ method: 'PUT', url: urls.body.uploads[0].url, headers: { 'content-type': 'application/pdf' }, payload: bytes });
  await owner.call('POST', `/sp/${sp}/statements`, { upload_ids: [urls.body.uploads[0].upload_id] });
  await h.t.db.runCrossFirm('test: move time', (tx) => tx.execute(sql`UPDATE statement_upload SET started_at = started_at - interval '2 minutes' WHERE started_at IS NOT NULL`));
  await h.app.get(StatementProcessor, { strict: false }).tick();
}
const accounts = async (sp: string) => (await owner.call('GET', `/sp/${sp}/bank-accounts`)).body.rows as { id: string; account_number: string; origin: string }[];
const statements = async (sp: string, filter?: object) => (await owner.call('POST', `/sp/${sp}/statements/query`, { first: 50, ...(filter ? { filter } : {}) })).body.items as { id: string }[];
const invoices = async (sp: string, filter: object) => (await owner.call('POST', `/sp/${sp}/invoices/query`, { first: 50, filter })).body.items as { id: string }[];
const remove = (sp: string, id: string) => owner.call('DELETE', `/sp/${sp}/bank-accounts/${id}`);
const rowsIn = async (sp: string) => (await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT count(*)::int AS n FROM statement WHERE sp_id = ${sp}`))).rows[0]!['n'];

const addAccount = async (sp: string, number: string) => (await owner.call('POST', `/sp/${sp}/bank-accounts`, { kind: 'DOMESTIC', account_number: number, currency: 'BAM' })).body.id as string;
let nextTaxId = 0;
async function invoice(sp: string, account: string, issue: boolean) {
  const customer = await owner.call('POST', `/sp/${sp}/customers`, { name: `Kupac ${account}${issue}`, type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: `4400000000${100 + (nextTaxId += 1)}`, address: 'Ulica 1', city: 'Banja Luka' });
  const res = await owner.call('POST', `/sp/${sp}/invoices`, {
    type: 'INVOICE', customer_id: customer.body.id, issued_at: '2026-10-05', due_at: '2026-10-20', currency: 'BAM', income_column: 'services', language: 'ba', issue,
    payment_account_id: account, lines: [{ description: 'Usluga', quantity: '1', unit_price: '100.00' }],
  });
  expect(res.body).not.toHaveProperty('error');
  return res.body as { id: string; version: number; payment_account_id: string | null };
}

beforeAll(async () => {
  h = await startHarness();
  firm = await h.fixtures.firm('Biro R');
  await h.fixtures.member(firm, 'owner@r.test', 'OWNER');
  owner = h.client();
  await owner.signIn('owner@r.test');
});
afterAll(async () => { await h?.stop(); });

describe('deleting an SP bank account', () => {
  it('a live statement keeps the account; the refusal counts them and its numbers open exactly those statements', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Live');
    await importStatement(sp, '10/2026');
    await importStatement(sp, '11/2026', '555-000-0099999-11');
    const account = (await accounts(sp)).find((a) => a.account_number === PRINTED.replace(/\D/g, ''))!;
    expect(account.origin).toBe('STATEMENT');
    const res = await remove(sp, account.id);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'BANK_ACCOUNT_IN_USE', params: { statements: 1, invoices: 0, statement_accounts: [PRINTED] } });
    expect(await statements(sp)).toHaveLength(2);
    expect(await statements(sp, { and: [{ account_number: { in: res.body.error.params.statement_accounts } }] })).toHaveLength(1);
    expect(await accounts(sp)).toHaveLength(2);
  });

  it('once its statement is deleted the account goes at once, and the purger still finishes', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Before purge');
    await importStatement(sp, '20/2026');
    const [account] = await accounts(sp);
    const [s] = await statements(sp);
    expect((await owner.call('DELETE', `/sp/${sp}/statements/${s!.id}`)).status).toBe(200);
    expect(await rowsIn(sp)).toBe(1); // Not purged yet.
    expect((await remove(sp, account!.id)).body).toEqual({ ok: true });
    expect(await accounts(sp)).toHaveLength(0);
    expect(await h.app.get(StatementPurger, { strict: false }).run()).toBe(1);
    expect(await rowsIn(sp)).toBe(0);
  });

  it('and after the purge', async () => {
    const sp = await h.fixtures.sp(firm, 'SP After purge');
    await importStatement(sp, '30/2026');
    const [account] = await accounts(sp);
    const [s] = await statements(sp);
    await owner.call('DELETE', `/sp/${sp}/statements/${s!.id}`);
    expect(await h.app.get(StatementPurger, { strict: false }).run()).toBe(1);
    expect((await remove(sp, account!.id)).body).toEqual({ ok: true });
  });

  it('an issued invoice keeps the account, also when cancelled; the count matches the filtered list', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Invoice');
    const id = await addAccount(sp, '5620000000000021');
    const inv = await invoice(sp, id, true);
    await invoice(sp, id, false); // A draft does not count.
    expect((await remove(sp, id)).body.error).toMatchObject({ code: 'BANK_ACCOUNT_IN_USE', params: { statements: 0, invoices: 1, statement_accounts: [] } });
    await owner.call('POST', `/sp/${sp}/invoices/${inv.id}/status`, { status: 'CANCELLED', reason: 'Greška', expected_version: inv.version });
    expect((await remove(sp, id)).body.error.params.invoices).toBe(1);
    expect((await invoices(sp, { and: [{ payment_account_id: { in: [id] } }, { status: { nin: ['DRAFT'] } }] })).map((i) => i.id)).toEqual([inv.id]);
  });

  it('a draft lets the account go and takes the default account when it is issued', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Draft');
    const keep = await addAccount(sp, '5620000000000039');
    const gone = await addAccount(sp, '5620000000000047');
    const draft = await invoice(sp, gone, false);
    expect(draft.payment_account_id).toBe(gone);
    expect((await remove(sp, gone)).body).toEqual({ ok: true });
    const now = (await owner.call('GET', `/sp/${sp}/invoices/${draft.id}`)).body;
    expect(now.payment_account_id).toBeNull();
    const issued = await owner.call('POST', `/sp/${sp}/invoices/${draft.id}/status`, { status: 'ISSUED', expected_version: now.version });
    expect(issued.body).toMatchObject({ status: 'ISSUED', payment_account_id: keep });
  });

  it('a foreign account a statement brought in with just its number can be marked inactive as it is', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Foreign');
    await importStatement(sp, '40/2026', '555-000-0088888-22', 'EUR');
    const [row] = (await owner.call('GET', `/sp/${sp}/bank-accounts`)).body.rows;
    expect(row).toMatchObject({ kind: 'FOREIGN', iban: null, swift: null, is_active: true });
    const put = (is_active: boolean) => owner.call('PUT', `/sp/${sp}/bank-accounts/${row.id}`, { kind: 'FOREIGN', account_number: row.account_number, currency: 'EUR', is_active, expected_version: row.version });
    expect((await put(true)).status).toBe(400);
    expect((await put(false)).body).toMatchObject({ is_active: false, account_number: row.account_number, origin: 'STATEMENT' });
  });
});
