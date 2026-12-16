import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { and, eq, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { REDIRECT, authorize, form, oauthTokens, pkce, registerClient } from '../test/oauth-flow';

let h: Harness;
let mcpUrl: URL;
let firmA: string, firmB: string, spA1: string, spA2: string, spB1: string;
const clients: Client[] = [];

/** One MCP tool call with an access token; `status` is the HTTP status when the endpoint refuses the token. */
async function mcp(token: string, name: string, args: Record<string, unknown> = {}): Promise<{ status: number; isError?: boolean; data?: any }> {
  const probe = await fetch(mcpUrl, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  if (probe.status !== 200) return { status: probe.status };
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  clients.push(client);
  const res = await client.callTool({ name, arguments: args });
  return { status: 200, isError: res.isError === true, data: JSON.parse((res.content as Array<{ text: string }>)[0]!.text) };
}
const spNames = async (token: string, args: Record<string, unknown> = {}) => ((await mcp(token, 'sps_list', { body: { first: 50 }, ...args })).data.items as Array<{ name: string }>).map((r) => r.name).sort();

const authorizeQuery = (clientId: string, challenge: string, extra: Record<string, string> = {}) => ({
  response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', ...extra,
});

beforeAll(async () => {
  h = await startHarness({ env: { RATE_LIMIT_AUTH_PER_MIN: '1000' } });
  await h.app.listen(0, '127.0.0.1');
  mcpUrl = new URL('/api/mcp', await h.app.getUrl());
  firmA = await h.fixtures.firm('Biro A');
  firmB = await h.fixtures.firm('Biro B');
  spA1 = await h.fixtures.sp(firmA, 'SP A1');
  spA2 = await h.fixtures.sp(firmA, 'SP A2');
  spB1 = await h.fixtures.sp(firmB, 'SP B1');
  await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  // Two contexts: owner of firm B and the user of an SP in firm A.
  const both = await h.fixtures.member(firmB, 'both@b.test', 'OWNER');
  await h.t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.spUser).values({ firmId: firmA, spId: spA1, userId: both }));
  await h.fixtures.member(firmA, 'leaver@a.test', 'ACCOUNTANT');
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await h?.stop();
});

describe('discovery', () => {
  it('serves the authorization server metadata (RFC 8414)', async () => {
    const res = await h.fastify.inject({ method: 'GET', url: '/.well-known/oauth-authorization-server' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.json()).toMatchObject({
      issuer: 'http://localhost:3000',
      authorization_endpoint: 'http://localhost:3000/oauth/authorize',
      token_endpoint: 'http://localhost:3000/api/oauth/token',
      registration_endpoint: 'http://localhost:3000/api/oauth/register',
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
  });
  it('serves the protected resource metadata (RFC 9728) at the root and at the resource path', async () => {
    for (const url of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp']) {
      const res = await h.fastify.inject({ method: 'GET', url });
      expect(res.json()).toMatchObject({ resource: 'http://localhost:3000/api/mcp', authorization_servers: ['http://localhost:3000'] });
    }
  });
});

describe('client registration (RFC 7591)', () => {
  const register = (payload: unknown) => h.fastify.inject({ method: 'POST', url: '/api/oauth/register', payload: payload as object });

  it('registers a public client and always answers token_endpoint_auth_method none', async () => {
    const res = await register({ client_name: '  Claude  ', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'client_secret_basic' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ client_name: 'Claude', token_endpoint_auth_method: 'none', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] });
    expect(res.json().client_secret).toBeUndefined();
  });
  it('accepts loopback http and a native app scheme', async () => {
    expect((await register({ redirect_uris: ['http://localhost:6274/oauth/callback', 'cursor://anysphere.cursor-retrieval/oauth/callback'] })).statusCode).toBe(201);
  });
  it('refuses plain http on a public host, script and data URLs, and missing redirects', async () => {
    for (const uris of [['http://evil.example/cb'], ['javascript:alert(1)'], ['data:text/html,x'], ['https://x.example/cb#frag'], [], undefined]) {
      const res = await register({ redirect_uris: uris });
      expect(res.statusCode, String(uris)).toBe(400);
      expect(res.json().error).toBe('invalid_redirect_uri');
    }
  });
});

describe('consent screen', () => {
  it('needs a signed-in user', async () => {
    const clientId = await registerClient(h);
    const res = await h.client().call('POST', '/oauth/authorize/preview', authorizeQuery(clientId, pkce().challenge));
    expect(res.status).toBe(401);
  });
  it('shows the client, where it returns to and the contexts to choose from', async () => {
    const clientId = await registerClient(h, 'Claude Desktop');
    const browser = h.client();
    await browser.signIn('both@b.test');
    const res = await browser.call('POST', '/oauth/authorize/preview', authorizeQuery(clientId, pkce().challenge));
    expect(res.status).toBe(200);
    expect(res.body.client_name).toBe('Claude Desktop');
    expect(res.body.redirect_origin).toBe('http://127.0.0.1:33418');
    expect(res.body.contexts.map((c: any) => `${c.role}:${c.firm_name}`).sort()).toEqual(['OWNER:Biro B', 'SP_USER:Biro A']);
  });
  it('refuses a bad request without sending the user anywhere', async () => {
    const clientId = await registerClient(h);
    const browser = h.client();
    await browser.signIn('owner@a.test');
    const { challenge } = pkce();
    const cases: Array<[Record<string, string>, string]> = [
      [{ client_id: '00000000-0000-7000-8000-000000000000' }, 'client'],
      [{ redirect_uri: 'http://127.0.0.1:33418/other' }, 'redirect_uri'],
      [{ redirect_uri: 'https://evil.example/callback' }, 'redirect_uri'],
      [{ code_challenge_method: 'plain' }, 'code_challenge_method'],
      [{ code_challenge: 'short' }, 'code_challenge'],
      [{ response_type: 'token' }, 'response_type'],
      [{ scope: 'admin' }, 'scope'],
      [{ resource: 'https://other.example/mcp' }, 'resource'],
    ];
    for (const [extra, reason] of cases) {
      const res = await browser.call('POST', '/oauth/authorize/preview', authorizeQuery(clientId, challenge, extra));
      expect(res.body.error?.code, reason).toBe('OAUTH_REQUEST_INVALID');
      expect(res.body.error.params.reason).toBe(reason);
    }
  });
  it('lets a loopback client come back on another port (RFC 8252)', async () => {
    const clientId = await registerClient(h);
    const browser = h.client();
    await browser.signIn('owner@a.test');
    const res = await browser.call('POST', '/oauth/authorize/preview', authorizeQuery(clientId, pkce().challenge, { redirect_uri: 'http://127.0.0.1:50000/callback' }));
    expect(res.status).toBe(200);
  });
  it('sends access_denied with the state back when the user declines', async () => {
    const clientId = await registerClient(h);
    const browser = h.client();
    await browser.signIn('owner@a.test');
    const res = await browser.call('POST', '/oauth/authorize/decide', { ...authorizeQuery(clientId, pkce().challenge), approve: false });
    const back = new URL(res.body.redirect_to);
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('state')).toBe('st-1');
    expect(back.searchParams.get('code')).toBeNull();
  });
  it('with several contexts the user must pick one, and only one of their own', async () => {
    const clientId = await registerClient(h);
    const browser = h.client();
    await browser.signIn('both@b.test');
    const q = authorizeQuery(clientId, pkce().challenge);
    expect((await browser.call('POST', '/oauth/authorize/decide', { ...q, approve: true })).body.error.code).toBe('FORBIDDEN');
    expect((await browser.call('POST', '/oauth/authorize/decide', { ...q, approve: true, firm_id: firmA, sp_id: null })).body.error.code).toBe('FORBIDDEN');
    const ok = await browser.call('POST', '/oauth/authorize/decide', { ...q, approve: true, firm_id: firmB, sp_id: null });
    expect(new URL(ok.body.redirect_to).searchParams.get('code')).toBeTruthy();
    expect(new URL(ok.body.redirect_to).searchParams.get('iss')).toBe('http://localhost:3000');
  });
});

describe('token endpoint', () => {
  it('exchanges a code once, only with the right verifier, client and redirect', async () => {
    const { clientId, code, verifier } = await authorize(h, 'owner@a.test');
    const other = await registerClient(h);
    const base = { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT };
    expect((await form(h, '/api/oauth/token', { ...base, code_verifier: pkce().verifier })).body.error).toBe('invalid_grant');
    // A failed attempt used the code up: nothing can be retried with a stolen code.
    expect((await form(h, '/api/oauth/token', { ...base, code_verifier: verifier })).body.error).toBe('invalid_grant');

    const second = await authorize(h, 'owner@a.test', { clientId });
    expect((await form(h, '/api/oauth/token', { ...base, code: second.code, code_verifier: second.verifier, client_id: other })).body.error).toBe('invalid_grant');
    const third = await authorize(h, 'owner@a.test', { clientId });
    expect((await form(h, '/api/oauth/token', { ...base, code: third.code, code_verifier: third.verifier, redirect_uri: 'http://127.0.0.1:1/x' })).body.error).toBe('invalid_grant');

    const fourth = await authorize(h, 'owner@a.test', { clientId });
    const ok = await form(h, '/api/oauth/token', { ...base, code: fourth.code, code_verifier: fourth.verifier });
    expect(ok.status).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'mcp:read' });
    expect(ok.body.access_token).toMatch(/^spa_/);
    expect(ok.body.refresh_token).toMatch(/^spr_/);
    expect((await form(h, '/api/oauth/token', { ...base, code: fourth.code, code_verifier: fourth.verifier })).body.error).toBe('invalid_grant');
  });
  it('accepts a JSON body too and refuses unknown grant types', async () => {
    const res = await h.fastify.inject({ method: 'POST', url: '/api/oauth/token', payload: { grant_type: 'password' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('unsupported_grant_type');
  });
  it('an access token reads through MCP; an expired one does not', async () => {
    const { access } = await oauthTokens(h, 'owner@a.test');
    expect(await spNames(access)).toEqual(['SP A1', 'SP A2']);
    await h.t.db.runCrossFirm('test', (tx) => tx.update(schema.oauthToken).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.oauthToken.kind, 'ACCESS')));
    expect((await mcp(access, 'sps_list', { body: { first: 5 } })).status).toBe(401);
  });
  it('a refresh token rotates; using an old one again ends the connection', async () => {
    const { clientId, access, refresh } = await oauthTokens(h, 'owner@a.test');
    const next = await form(h, '/api/oauth/token', { grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId });
    expect(next.status).toBe(200);
    expect(next.body.refresh_token).not.toBe(refresh);
    expect((await mcp(access, 'sps_list')).status).toBe(401);
    expect(await spNames(next.body.access_token)).toEqual(['SP A1', 'SP A2']);

    const replay = await form(h, '/api/oauth/token', { grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId });
    expect(replay.body.error).toBe('invalid_grant');
    expect((await mcp(next.body.access_token, 'sps_list')).status).toBe(401);
    expect((await form(h, '/api/oauth/token', { grant_type: 'refresh_token', refresh_token: next.body.refresh_token, client_id: clientId })).body.error).toBe('invalid_grant');
  });
  it('revoking the refresh token (RFC 7009) ends the connection', async () => {
    const { access, refresh } = await oauthTokens(h, 'owner@a.test');
    expect((await form(h, '/api/oauth/revoke', { token: refresh })).status).toBe(200);
    expect((await mcp(access, 'sps_list')).status).toBe(401);
    expect((await form(h, '/api/oauth/revoke', { token: 'unknown' })).status).toBe(200);
  });
});

describe('narrowed to the chosen context', () => {
  it('a firm connection sees that firm only, whatever firm_id the tool is given', async () => {
    const { access } = await oauthTokens(h, 'both@b.test', { context: { firm_id: firmB, sp_id: null } });
    expect(await spNames(access)).toEqual(['SP B1']);
    const other = await mcp(access, 'sps_list', { firm_id: firmA, body: { first: 5 } });
    expect(other.data.error.code).toBe('NOT_FOUND');
    expect((await mcp(access, 'sps_get', { spId: spA1 })).data.error.code).toBe('NOT_FOUND');
  });
  it('an SP connection sees its SP only', async () => {
    const { access } = await oauthTokens(h, 'both@b.test', { context: { firm_id: firmA, sp_id: spA1 } });
    expect((await mcp(access, 'sps_get', { spId: spA1 })).data.name).toBe('SP A1');
    expect((await mcp(access, 'sps_get', { spId: spA2 })).data.error.code).toBe('NOT_FOUND');
    expect((await mcp(access, 'sps_get', { spId: spB1 })).data.error.code).toBe('NOT_FOUND');
  });
  it('stops working when the user leaves the firm', async () => {
    const { access } = await oauthTokens(h, 'leaver@a.test');
    expect((await mcp(access, 'sps_list', { body: { first: 5 } })).isError).toBe(false);
    await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`UPDATE firm_member SET status = 'DISABLED' WHERE user_id = (SELECT id FROM "user" WHERE email = 'leaver@a.test')`));
    expect((await mcp(access, 'sps_list', { body: { first: 5 } })).data.error.code).toBe('FORBIDDEN');
  });
});

describe('connected apps', () => {
  it('lists the live connections and revokes one, with an audit trail', async () => {
    const clientId = await registerClient(h, 'Revocable app');
    const { access, browser } = await oauthTokens(h, 'owner@a.test', { clientId });
    const list = await browser.call('GET', '/me/connections');
    const mine = list.body.items.find((c: any) => c.client_name === 'Revocable app');
    expect(mine).toMatchObject({ firm_name: 'Biro A', sp_name: null });

    const stranger = h.client();
    await stranger.signIn('both@b.test');
    expect((await stranger.call('POST', `/me/connections/${mine.id}/revoke`)).status).toBe(404);

    expect((await browser.call('POST', `/me/connections/${mine.id}/revoke`)).status).toBe(200);
    expect((await mcp(access, 'sps_list')).status).toBe(401);
    expect((await browser.call('GET', '/me/connections')).body.items.some((c: any) => c.id === mine.id)).toBe(false);

    const audit = await h.t.db.runCrossFirm('test read', (tx) => tx.select({ action: schema.auditEvent.action }).from(schema.auditEvent)
      .where(and(eq(schema.auditEvent.firmId, firmA), sql`${schema.auditEvent.action} LIKE 'oauth.%'`)));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['oauth.granted', 'oauth.revoked']));
  });
  it('shows the SP name for an SP connection', async () => {
    const { browser } = await oauthTokens(h, 'both@b.test', { context: { firm_id: firmA, sp_id: spA1 } });
    const items = (await browser.call('GET', '/me/connections')).body.items;
    expect(items.some((c: any) => c.firm_name === 'Biro A' && c.sp_name === 'SP A1')).toBe(true);
  });
});
