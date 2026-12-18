import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { eq, schema, sql } from '@sp/db';
import { operations } from '@sp/contracts';
import { PASSWORD, startHarness, type Harness } from '../test/harness';
import { oauthTokens } from '../test/oauth-flow';
import { bankLine } from '../test/ledger-fixtures';

let h: Harness;
let url: URL;
let firmA: string, firmB: string, spA1: string, spA2: string, spB1: string;
let customerA1: string;
let personA1: string, invoiceA1: string, expenseA1: string, incomeA1: string;
/** A natural person's id and a third party's bank account: neither may ever leave the MCP endpoint in full. */
const JMBG = '0101990100005';
const COUNTERPARTY_ACCOUNT = '5550000099998888';
const OWN_ACCOUNT = '5620000000000013';
const tokens: Record<string, string> = {};
const clients: Client[] = [];

/** The web session token: what the endpoint used to take and must now refuse. */
async function sessionToken(email: string): Promise<string> {
  const res = await h.fastify.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email, password: PASSWORD } });
  const cookie = (res.headers['set-cookie'] as string[]).map((c) => c.split(';')[0]!).find((c) => c.startsWith('sp.session_token='))!;
  return decodeURIComponent(cookie.slice('sp.session_token='.length));
}
const token = async (email: string) => (await oauthTokens(h, email)).access;

async function connect(who: string): Promise<Client> {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${tokens[who]}` } } }));
  clients.push(client);
  return client;
}

async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const res = await c.callTool({ name, arguments: args });
  const text = (res.content as Array<{ text: string }>)[0]!.text;
  return { isError: res.isError === true, data: JSON.parse(text) as any };
}

beforeAll(async () => {
  // One user makes well over the production limit of MCP requests here; the limit itself is tested below.
  h = await startHarness({ env: { MCP_RATE_LIMIT_PER_MIN: '1000', RATE_LIMIT_AUTH_PER_MIN: '1000' } });
  await h.app.listen(0, '127.0.0.1');
  url = new URL('/api/mcp', await h.app.getUrl());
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
  await h.fixtures.member(await h.fixtures.firm('Biro C'), 'limited@c.test', 'OWNER');
  for (const [k, e] of [['owner', 'owner@a.test'], ['acc', 'acc@a.test'], ['sp', 'sp@a.test'], ['other', 'other@b.test'], ['limited', 'limited@c.test']] as const) tokens[k] = await token(e);

  const owner = h.client();
  await owner.signIn('owner@a.test');
  const created = await owner.call('POST', `/sp/${spA1}/customers`, {
    name: 'Kupac Jedan', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka',
  });
  customerA1 = created.body.id;

  // Data for the per-tool calls and the masking checks.
  await h.t.db.runCrossFirm('test fixture', (tx) => tx.update(schema.sp).set({ jmbg: JMBG }).where(eq(schema.sp.id, spA1)));
  const person = await owner.call('POST', `/sp/${spA1}/customers`, {
    name: 'Petar Petrović', type: 'DOMESTIC_PERSON', country: 'BA', tax_id: JMBG, address: 'Ulica 2', city: 'Banja Luka',
  });
  expect(person.status).toBeLessThan(300);
  personA1 = person.body.id;
  expect((await owner.call('POST', `/sp/${spA1}/bank-accounts`, { kind: 'DOMESTIC', account_number: OWN_ACCOUNT, currency: 'BAM', is_default: true })).status).toBeLessThan(300);
  await bankLine(h, firmA, spA1, { direction: 'IN', amount: '250.00', postedAt: '2026-12-03', counterpartyAccount: COUNTERPARTY_ACCOUNT });
  const invoice = await owner.call('POST', `/sp/${spA1}/invoices`, {
    customer_id: customerA1, issued_at: '2026-12-07', due_at: '2026-12-22', lines: [{ description: 'Usluga', quantity: '1', unit_price: '100.00' }],
  });
  expect(invoice.status).toBeLessThan(300);
  invoiceA1 = invoice.body.id;
  const expense = await owner.call('POST', `/sp/${spA1}/expenses`, { date: '2026-12-02', title: 'Gorivo', amount: '80.00' });
  expect(expense.status).toBeLessThan(300);
  expenseA1 = expense.body.id;
  const income = await owner.call('POST', `/sp/${spA1}/income-book`, { posted_at: '2026-12-04', description: 'Gotovinska prodaja', column: 'services', amount: '100.00' });
  expect(income.status).toBeLessThan(300);
  incomeA1 = income.body.id;
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await h?.stop();
});

describe('endpoint authentication', () => {
  const post = (headers: Record<string, string>) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });

  it('rejects a request without a token and points at the discovery document', async () => {
    const res = await post({});
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/api/mcp"');
  });
  it('rejects a bad token', async () => {
    const res = await post({ authorization: 'Bearer nope' });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });
  it('refuses a web session, as a cookie or as a bearer token', async () => {
    const session = await sessionToken('owner@a.test');
    expect((await post({ cookie: `sp.session_token=${encodeURIComponent(session)}` })).status).toBe(401);
    expect((await post({ authorization: `Bearer ${session}` })).status).toBe(401);
  });
  it('rejects a foreign browser origin', async () => {
    expect((await post({ authorization: `Bearer ${tokens.owner}`, origin: 'https://evil.example' })).status).toBe(403);
  });
  it('limits requests per user per minute', async () => {
    const before = h.env.MCP_RATE_LIMIT_PER_MIN;
    h.env.MCP_RATE_LIMIT_PER_MIN = 2;
    try {
      const auth = { authorization: `Bearer ${tokens.limited}` };
      expect((await post(auth)).status).toBe(200);
      expect((await post(auth)).status).toBe(200);
      const third = await post(auth);
      expect(third.status).toBe(429);
      expect(((await third.json()) as any).error.code).toBe('RATE_LIMITED');
      expect((await post({ authorization: `Bearer ${tokens.other}` })).status).toBe(200);
    } finally {
      h.env.MCP_RATE_LIMIT_PER_MIN = before;
    }
  });
});

describe('tool listing', () => {
  it('lists exactly the flagged read operations, all marked read-only, and no write', async () => {
    const c = await connect('owner');
    const { tools } = await c.listTools();
    const expected = operations.filter((o) => o.read && o.mcp?.expose && (o.scope === 'sp' || o.scope === 'firm')).map((o) => o.name.replaceAll('.', '_'));
    expect(tools.map((t) => t.name).sort()).toEqual([...expected].sort());
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['customers_list', 'customers_get', 'sps_list', 'sps_get', 'team_list']));
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.name).not.toMatch(/create|update|archive|delete|invite|revoke|disable|enable|remove|assign|activate|sign_in|sign_out/);
    }
  });

  it('refuses to call a write operation by name', async () => {
    const c = await connect('owner');
    const r = await call(c, 'customers_create', { spId: spA1, body: { name: 'x' } });
    expect(r.isError).toBe(true);
    expect(r.data.error.code).toBe('NOT_FOUND');
  });
});

describe('a call per read operation', () => {
  it('customers_list and customers_get', async () => {
    const c = await connect('owner');
    const list = await call(c, 'customers_list', { spId: spA1, body: { first: 50 } });
    expect(list.isError).toBe(false);
    expect(list.data.items.map((r: any) => r.name).sort()).toEqual(['Kupac Jedan', 'Petar Petrović']);
    const one = await call(c, 'customers_get', { spId: spA1, id: customerA1 });
    expect(one.data.id).toBe(customerA1);
  });
  it('sps_list and sps_get', async () => {
    const c = await connect('owner');
    const list = await call(c, 'sps_list', { body: { first: 50 } });
    expect(list.data.items.map((r: any) => r.name).sort()).toEqual(['SP A1', 'SP A2']);
    expect((await call(c, 'sps_get', { spId: spA2 })).data.name).toBe('SP A2');
  });
  it('team_list', async () => {
    const c = await connect('owner');
    const r = await call(c, 'team_list');
    expect(r.isError).toBe(false);
    expect(r.data.rows.map((m: any) => m.email).sort()).toEqual(['acc@a.test', 'owner@a.test']);
  });
  it('validates input like the HTTP API', async () => {
    const c = await connect('owner');
    const r = await call(c, 'customers_get', { spId: 'not-a-uuid', id: customerA1 });
    expect(r.isError).toBe(true);
    expect(r.data.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('every exposed tool', () => {
  type Ctx = { list: (name: string, args: Record<string, unknown>) => Promise<any> };
  type Case = { args: (c: Ctx) => Promise<Record<string, unknown>> | Record<string, unknown>; missing?: true; check?: (data: any) => void };
  const sp = (extra: Record<string, unknown> = {}) => () => ({ spId: spA1, ...extra });
  const firm = (extra: Record<string, unknown> = {}) => () => extra;
  const YEAR = { body: { year: 2026 } };
  const MONTH = { body: { month: '2026-12' } };
  /** A get whose row the fixtures do not create: the call must still reach the handler, in scope, and find nothing. */
  const ABSENT = '00000000-0000-4000-8000-000000000000';
  const firstId = (list: string, args: Record<string, unknown> = { body: {} }) => async (c: Ctx) =>
    ({ spId: spA1, id: (await c.list(list, { spId: spA1, ...args })).items[0].id });

  /** One entry per tool. A new flagged read fails the coverage test below until it gets a call here. */
  const cases: Record<string, Case> = {
    customers_list: { args: sp({ body: {} }), check: (d) => expect(d.items).toHaveLength(2) },
    customers_get: { args: () => ({ spId: spA1, id: personA1 }), check: (d) => expect(d.tax_id).toBe('•••••••••0005') },
    invoices_list: { args: sp({ body: {} }), check: (d) => expect(d.items).toHaveLength(1) },
    invoices_get: { args: () => ({ spId: spA1, id: invoiceA1 }), check: (d) => expect(d.id).toBe(invoiceA1) },
    sps_list: { args: firm({ body: {} }) },
    sps_get: { args: sp(), check: (d) => expect(d.jmbg_masked).toBe('•••••••••0005') },
    pdv_year: { args: sp(YEAR) },
    supplier_invoices_list: { args: sp({ body: {} }) },
    supplier_invoices_get: { args: sp({ id: ABSENT }), missing: true },
    books_kr_list: { args: sp({ body: {} }) },
    books_kr_summary: { args: sp(YEAR) },
    books_kpo_list: { args: sp({ body: {} }) },
    books_kpo_summary: { args: sp(YEAR) },
    books_kss_entries: { args: sp({ body: {} }) },
    books_kss_assets: { args: sp({ body: {} }) },
    books_kss_asset_get: { args: sp({ id: ABSENT }), missing: true },
    team_list: { args: firm() },
    statements_uploads: { args: sp() },
    statements_list: { args: sp({ body: {} }), check: (d) => expect(d.items).toHaveLength(1) },
    statements_get: { args: firstId('statements_list') },
    transactions_list: { args: sp({ body: {} }), check: (d) => expect(d.items[0].counterparty_account).toBe('••••••••••••8888') },
    transactions_get: { args: firstId('transactions_list'), check: (d) => expect(d.counterparty_account).toBe('••••••••••••8888') },
    firm_transactions_list: { args: firm({ body: {} }) },
    firm_transactions_summary: { args: firm() },
    review_list: { args: sp({ body: {} }) },
    sp_settings_get: { args: sp() },
    sp_bank_accounts_list: { args: sp(), check: (d) => expect(JSON.stringify(d)).toContain(OWN_ACCOUNT) },
    calculators_sp_context: { args: sp() },
    rules_list: { args: sp({ body: {} }) },
    income_book_list: { args: sp({ body: {} }) },
    income_book_summary: { args: sp(YEAR) },
    income_book_get: { args: () => ({ spId: spA1, id: incomeA1 }), check: (d) => expect(d.id).toBe(incomeA1) },
    expenses_list: { args: sp({ body: {} }) },
    expenses_summary: { args: sp({ body: { from: '2026-01-01', to: '2026-12-31' } }) },
    expenses_get: { args: () => ({ spId: spA1, id: expenseA1 }), check: (d) => expect(d.id).toBe(expenseA1) },
    expense_categories_list: { args: sp() },
    taxes_list: { args: sp({ body: {} }) },
    taxes_summary: { args: sp(YEAR) },
    taxes_get: { args: sp({ id: ABSENT }), missing: true },
    tax_advances_list: { args: sp() },
    forms_list: { args: sp({ body: {} }) },
    documents_list: { args: sp({ body: {} }) },
    documents_get: { args: sp({ id: ABSENT }), missing: true },
    credits_get: { args: firm() },
    credits_ledger: { args: firm({ body: {} }) },
    overview_list: { args: firm(MONTH) },
    overview_get: { args: sp(MONTH) },
    obligations_list: { args: sp({ body: {} }) },
    fees_schedule: { args: sp() },
    fees_report: { args: firm(MONTH) },
    fees_collection_summary: { args: firm(MONTH) },
    fees_collection_list: { args: firm(MONTH) },
    fees_ledger: { args: sp() },
    dashboard_get: { args: sp({ body: {} }) },
  };

  it('has a call for every exposed tool, and none for a tool that is not exposed', async () => {
    const { tools } = await (await connect('owner')).listTools();
    expect(Object.keys(cases).sort()).toEqual(tools.map((t) => t.name).sort());
  });

  it.each(Object.keys(cases))('%s answers the owner, and never with a JMBG or a third party’s account in full', async (name) => {
    const c = await connect('owner');
    const ctx: Ctx = { list: async (n, a) => (await call(c, n, a)).data };
    const tc = cases[name]!;
    const r = await call(c, name, await tc.args(ctx));
    if (tc.missing) {
      expect(r.isError).toBe(true);
      expect(r.data.error.code).toBe('NOT_FOUND');
      return;
    }
    expect(r.data.error).toBeUndefined();
    expect(r.isError).toBe(false);
    const text = JSON.stringify(r.data);
    expect(text).not.toContain(JMBG);
    expect(text).not.toContain(COUNTERPARTY_ACCOUNT);
    tc.check?.(r.data);
  });
});

describe('access and isolation', () => {
  it('permissions: an SP user cannot read the team', async () => {
    const c = await connect('sp');
    const r = await call(c, 'team_list');
    expect(r.isError).toBe(true);
    expect(r.data.error.code).toBe('FORBIDDEN');
  });
  it('an accountant sees only assigned SPs', async () => {
    const c = await connect('acc');
    expect((await call(c, 'customers_list', { spId: spA1, body: { first: 10 } })).isError).toBe(false);
    const denied = await call(c, 'customers_list', { spId: spA2, body: { first: 10 } });
    expect(denied.isError).toBe(true);
    expect(denied.data.error.code).toBe('FORBIDDEN');
  });
  it('an SP user sees only their own SP', async () => {
    const c = await connect('sp');
    expect((await call(c, 'customers_get', { spId: spA1, id: customerA1 })).data.id).toBe(customerA1);
    const other = await call(c, 'customers_list', { spId: spA2, body: { first: 10 } });
    expect(other.isError).toBe(true);
    expect(other.data.error.code).toBe('NOT_FOUND');
    expect((await call(c, 'sps_get', { spId: spA1 })).data.name).toBe('SP A1');
    expect((await call(c, 'sps_get', { spId: spA2 })).data.error.code).toBe('NOT_FOUND');
  });
  it('another firm cannot see this firm: SPs, customers and team stay hidden', async () => {
    const c = await connect('other');
    const sps = await call(c, 'sps_list', { body: { first: 50 } });
    expect(sps.data.items.map((r: any) => r.name)).toEqual(['SP B1']);
    for (const spId of [spA1, spA2]) {
      const r = await call(c, 'customers_list', { spId, body: { first: 10 } });
      expect(r.data.error.code).toBe('NOT_FOUND');
    }
    expect((await call(c, 'customers_get', { spId: spB1, id: customerA1 })).data.error.code).toBe('NOT_FOUND');
    expect((await call(c, 'sps_get', { spId: spA1 })).data.error.code).toBe('NOT_FOUND');
    expect((await call(c, 'team_list')).data.rows.map((m: any) => m.email)).toEqual(['other@b.test']);
  });
  it('a firm_id the user does not belong to finds nothing', async () => {
    const c = await connect('owner');
    const r = await call(c, 'sps_list', { firm_id: firmB, body: { first: 50 } });
    expect(r.isError).toBe(true);
    expect(r.data.error.code).toBe('NOT_FOUND');
  });
});

describe('audit', () => {
  it('writes one audit event per call with source mcp, including denials', async () => {
    const rows = await h.t.db.runCrossFirm('test read', (tx) => tx.select().from(schema.auditEvent).where(sql`${schema.auditEvent.source} = 'mcp'`));
    expect(rows.length).toBeGreaterThan(5);
    const ok = rows.find((r) => r.action === 'mcp.customers.list' && (r.after as any).outcome === 'ok');
    expect(ok).toMatchObject({ firmId: firmA, spId: spA1, actorType: 'member', entity: 'operation' });
    expect(rows.some((r) => (r.after as any).outcome === 'FORBIDDEN')).toBe(true);
    expect(rows.every((r) => r.requestId)).toBe(true);
  });
});
