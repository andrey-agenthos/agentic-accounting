import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { schema, sql } from '@sp/db';
import { operations } from '@sp/contracts';
import { PASSWORD, startHarness, type Harness } from '../test/harness';

let h: Harness;
let url: URL;
let firmA: string, firmB: string, spA1: string, spA2: string, spB1: string;
let customerA1: string;
const tokens: Record<string, string> = {};
const clients: Client[] = [];

async function token(email: string): Promise<string> {
  const res = await h.fastify.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email, password: PASSWORD } });
  const cookie = (res.headers['set-cookie'] as string[]).map((c) => c.split(';')[0]!).find((c) => c.startsWith('sp.session_token='))!;
  return cookie.slice('sp.session_token='.length);
}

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
  h = await startHarness();
  await h.app.listen(0, '127.0.0.1');
  url = new URL('/mcp', await h.app.getUrl());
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
  for (const [k, e] of [['owner', 'owner@a.test'], ['acc', 'acc@a.test'], ['sp', 'sp@a.test'], ['other', 'other@b.test']] as const) tokens[k] = await token(e);

  const owner = h.client();
  await owner.signIn('owner@a.test');
  const created = await owner.call('POST', `/sp/${spA1}/customers`, {
    name: 'Kupac Jedan', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka',
  });
  customerA1 = created.body.id;
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await h?.stop();
});

describe('endpoint authentication', () => {
  const post = (headers: Record<string, string>) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });

  it('rejects a request without a token', async () => {
    expect((await post({})).status).toBe(401);
  });
  it('rejects a bad token', async () => {
    expect((await post({ authorization: 'Bearer nope' })).status).toBe(401);
  });
  it('ignores the session cookie, so a browser cannot drive the endpoint', async () => {
    expect((await post({ cookie: `sp.session_token=${tokens.owner}` })).status).toBe(401);
  });
  it('rejects a foreign browser origin', async () => {
    expect((await post({ authorization: `Bearer ${tokens.owner}`, origin: 'https://evil.example' })).status).toBe(403);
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
    expect(list.data.items.map((r: any) => r.name)).toEqual(['Kupac Jedan']);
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
