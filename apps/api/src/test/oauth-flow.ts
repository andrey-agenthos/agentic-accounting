import { createHash, randomBytes } from 'node:crypto';
import type { Harness } from './harness';

export const REDIRECT = 'http://127.0.0.1:33418/callback';

export const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

/** Form POST to an OAuth endpoint, the way MCP clients send it. */
export async function form(h: Harness, path: string, body: Record<string, string>) {
  const res = await h.fastify.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(body).toString() });
  return { status: res.statusCode, body: res.body ? (JSON.parse(res.body) as any) : undefined, headers: res.headers };
}

export async function registerClient(h: Harness, name = 'Test client', redirectUris = [REDIRECT]): Promise<string> {
  const res = await h.fastify.inject({ method: 'POST', url: '/api/oauth/register', payload: { client_name: name, redirect_uris: redirectUris } });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.body}`);
  return (JSON.parse(res.body) as { client_id: string }).client_id;
}

/**
 * The whole browser part of the flow for one user: signs in, approves on the consent screen (for `context`, or the only
 * one the user has) and returns the code with its verifier.
 */
export async function authorize(h: Harness, email: string, opts: { clientId?: string; context?: { firm_id: string; sp_id: string | null } } = {}) {
  const clientId = opts.clientId ?? (await registerClient(h));
  const { verifier, challenge } = pkce();
  const browser = h.client();
  await browser.signIn(email);
  const query = { response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'mcp:read' };
  const decided = await browser.call('POST', '/oauth/authorize/decide', { ...query, approve: true, ...(opts.context ? { firm_id: opts.context.firm_id, sp_id: opts.context.sp_id } : {}) });
  if (decided.status !== 200) throw new Error(`decide failed: ${JSON.stringify(decided.body)}`);
  const code = new URL(decided.body.redirect_to as string).searchParams.get('code')!;
  return { clientId, code, verifier, browser };
}

/** Access and refresh token for a user, through the real endpoints. */
export async function oauthTokens(h: Harness, email: string, opts: Parameters<typeof authorize>[2] = {}) {
  const { clientId, code, verifier, browser } = await authorize(h, email, opts);
  const res = await form(h, '/api/oauth/token', { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT });
  if (res.status !== 200) throw new Error(`token failed: ${JSON.stringify(res.body)}`);
  return { clientId, browser, access: res.body.access_token as string, refresh: res.body.refresh_token as string };
}
