import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, OAUTH_ACCESS_TTL_SECONDS, OAUTH_CODE_TTL_SECONDS, OAUTH_REFRESH_TTL_SECONDS, OAUTH_SCOPE,
  type AuthorizePreview, type AuthorizeRequest, type Connection, type Context,
} from '@sp/contracts';
import { and, eq, inArray, isNull, schema, sql, type Database } from '@sp/db';
import type { Env } from '../env';
import { loadContexts } from '../platform/access';
import { recordAudit } from '../platform/audit';
import type { UserContext } from '../platform/operations';
import { DATABASE, ENV } from '../platform/tokens';

/** An RFC 6749 error for the token, registration and revocation endpoints (`{ error, error_description }`). */
export class OAuthError extends Error {
  constructor(readonly error: string, readonly description: string, readonly status = 400) {
    super(error);
  }
}

/** What the MCP endpoint knows about a caller once its access token checks out. */
export type OAuthCaller = {
  user: { id: string; email: string; name: string };
  context: { firmId: string; spId: string | null };
  grantId: string;
};

type CheckedRequest = {
  client: typeof schema.oauthClient.$inferSelect;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  resource: string | null;
  state: string | undefined;
};

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const FORBIDDEN_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:']);
const B64URL = /^[A-Za-z0-9_-]+$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const MAX_REDIRECT_URIS = 10;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const opaque = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;
const invalid = (reason: string) => new AppError('OAUTH_REQUEST_INVALID', { reason });
const later = (seconds: number) => new Date(Date.now() + seconds * 1000);

/** https anywhere, http only on a loopback host (RFC 8252 §7.3), or a native app's private-use scheme (§7.1). */
function acceptableRedirect(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.hash) return null;
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname) ? url : null;
  return FORBIDDEN_SCHEMES.has(url.protocol) ? null : url;
}

/** Exact match, except that a loopback redirect may use any port (RFC 8252 §7.3: native apps pick a free one). */
function redirectMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  const a = acceptableRedirect(registered);
  const b = acceptableRedirect(requested);
  if (!a || !b || a.protocol !== 'http:' || !LOOPBACK.has(a.hostname)) return false;
  return a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search && b.protocol === 'http:';
}

/**
 * The OAuth 2.1 authorization server for the MCP endpoint (tech spec 04 §4.6): dynamic client registration for public
 * clients, authorization code with PKCE (S256 only), refresh token rotation with reuse detection, revocation. Consent is
 * given in the web app, signed in with the normal session; a grant is bound to the one context the user picked there.
 * Access tokens are opaque, live one hour and only work on `/api/mcp`.
 */
@Injectable()
export class OAuthService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private get base(): string {
    return this.env.API_BASE_URL.replace(/\/+$/, '');
  }

  /** The protected resource: what an access token is for (RFC 8707 audience). */
  get resource(): string {
    return `${this.base}/api/mcp`;
  }

  get resourceMetadataUrl(): string {
    return `${this.base}/.well-known/oauth-protected-resource/api/mcp`;
  }

  /** RFC 8414. The authorization endpoint is a page of the web app (same origin, `/api` is proxied to us). */
  authorizationServerMetadata() {
    return {
      issuer: this.base,
      authorization_endpoint: `${this.base}/oauth/authorize`,
      token_endpoint: `${this.base}/api/oauth/token`,
      registration_endpoint: `${this.base}/api/oauth/register`,
      revocation_endpoint: `${this.base}/api/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [OAUTH_SCOPE],
      authorization_response_iss_parameter_supported: true,
    };
  }

  /** RFC 9728. */
  protectedResourceMetadata() {
    return {
      resource: this.resource,
      authorization_servers: [this.base],
      scopes_supported: [OAUTH_SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'Tabula (read-only)',
    };
  }

  // ── Dynamic client registration (RFC 7591) ──────────────────────────────────────────────────────

  async register(body: unknown) {
    const meta = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const uris = meta['redirect_uris'];
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECT_URIS || !uris.every((u) => typeof u === 'string' && u.length <= 2048 && acceptableRedirect(u))) {
      throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be https, http on a loopback host, or a private-use scheme');
    }
    const grantTypes = meta['grant_types'];
    if (grantTypes !== undefined && (!Array.isArray(grantTypes) || grantTypes.some((g) => g !== 'authorization_code' && g !== 'refresh_token'))) {
      throw new OAuthError('invalid_client_metadata', 'only authorization_code and refresh_token are supported');
    }
    const responseTypes = meta['response_types'];
    if (responseTypes !== undefined && (!Array.isArray(responseTypes) || responseTypes.some((r) => r !== 'code'))) {
      throw new OAuthError('invalid_client_metadata', 'only the code response type is supported');
    }
    const rawName = typeof meta['client_name'] === 'string' ? meta['client_name'].replace(/\s+/g, ' ').trim() : '';
    const name = (rawName || 'MCP client').slice(0, 100);
    const [client] = await this.db.authDb().insert(schema.oauthClient).values({ name, redirectUris: uris as string[] }).returning();
    // Public clients only: whatever auth method was asked for, the answer says `none` (RFC 7591 §3.2.1 lets us replace it).
    return {
      client_id: client!.id,
      client_id_issued_at: Math.floor(client!.createdAt.getTime() / 1000),
      client_name: client!.name,
      redirect_uris: client!.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  // ── Authorization (the consent screen) ──────────────────────────────────────────────────────────

  private async check(req: AuthorizeRequest): Promise<CheckedRequest> {
    if (!req.client_id || !/^[0-9a-f-]{36}$/i.test(req.client_id)) throw invalid('client');
    const [client] = await this.db.authDb().select().from(schema.oauthClient).where(eq(schema.oauthClient.id, req.client_id));
    if (!client) throw invalid('client');
    // Without a registered redirect we must not send the user anywhere (RFC 6749 §4.1.2.1): the page shows the error.
    const redirectUri = req.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0]! : undefined);
    if (!redirectUri || !client.redirectUris.some((r) => redirectMatches(r, redirectUri))) throw invalid('redirect_uri');
    if (req.response_type !== 'code') throw invalid('response_type');
    if (req.code_challenge_method !== 'S256') throw invalid('code_challenge_method');
    if (!req.code_challenge || req.code_challenge.length !== 43 || !B64URL.test(req.code_challenge)) throw invalid('code_challenge');
    const scopes = (req.scope ?? '').split(' ').filter(Boolean);
    if (scopes.some((s) => s !== OAUTH_SCOPE)) throw invalid('scope');
    const resource = req.resource ? req.resource.replace(/\/+$/, '') : null;
    if (resource && resource !== this.resource) throw invalid('resource');
    return { client, redirectUri, codeChallenge: req.code_challenge, scope: OAUTH_SCOPE, resource, state: req.state };
  }

  private redirect(uri: string, query: Record<string, string | undefined>): string {
    const url = new URL(uri);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v);
    return url.toString();
  }

  async preview(ctx: UserContext, req: AuthorizeRequest): Promise<AuthorizePreview> {
    const checked = await this.check(req);
    const contexts = await loadContexts(this.db, ctx.user.id);
    if (contexts.length === 0) throw new AppError('FORBIDDEN');
    const url = new URL(checked.redirectUri);
    return { client_name: checked.client.name, redirect_origin: url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : `${url.protocol}//${url.host}`, contexts };
  }

  async decide(ctx: UserContext, req: AuthorizeRequest & { approve: boolean; firm_id?: string | undefined; sp_id?: string | null | undefined }): Promise<{ redirect_to: string }> {
    const checked = await this.check(req);
    if (!req.approve) return { redirect_to: this.redirect(checked.redirectUri, { error: 'access_denied', state: checked.state, iss: this.base }) };
    const contexts = await loadContexts(this.db, ctx.user.id);
    const chosen = this.pick(contexts, req.firm_id, req.sp_id ?? null);
    if (!chosen) throw new AppError('FORBIDDEN');
    const code = opaque('');
    await this.db.authDb().transaction(async (tx) => {
      // Old unused codes are only clutter; this keeps the table small without a job.
      await tx.delete(schema.oauthCode).where(sql`${schema.oauthCode.expiresAt} < now()`);
      await tx.insert(schema.oauthCode).values({
        codeHash: sha256(code), clientId: checked.client.id, userId: ctx.user.id, contextFirmId: chosen.firm_id, contextSpId: chosen.sp_id,
        redirectUri: checked.redirectUri, codeChallenge: checked.codeChallenge, scope: checked.scope, resource: checked.resource,
        expiresAt: later(OAUTH_CODE_TTL_SECONDS),
      });
    });
    await this.audit(ctx, chosen, 'oauth.granted', null, { client_id: checked.client.id, client_name: checked.client.name });
    return { redirect_to: this.redirect(checked.redirectUri, { code, state: checked.state, iss: this.base }) };
  }

  private pick(contexts: Context[], firmId: string | undefined, spId: string | null): Context | null {
    if (!firmId) return contexts.length === 1 ? contexts[0]! : null;
    return contexts.find((c) => c.firm_id === firmId && c.sp_id === spId) ?? null;
  }

  private async audit(ctx: UserContext, context: { firm_id: string; sp_id: string | null; role: string }, action: string, entityId: string | null, after: unknown): Promise<void> {
    const actor = { type: context.role === 'SP_USER' ? ('sp_user' as const) : ('member' as const), id: ctx.user.id };
    await this.db.runInScope({ firmId: context.firm_id, spId: context.role === 'SP_USER' ? (context.sp_id ?? undefined) : undefined, actor }, (tx) =>
      recordAudit(tx, { firmId: context.firm_id, actor, requestId: ctx.requestId }, { spId: context.sp_id, action, entity: 'oauth_grant', entityId, after, source: 'ui' }),
    );
  }

  // ── Token endpoint ──────────────────────────────────────────────────────────────────────────────

  async token(form: Record<string, string>) {
    if (form['grant_type'] === 'authorization_code') return this.exchangeCode(form);
    if (form['grant_type'] === 'refresh_token') return this.refresh(form);
    throw new OAuthError('unsupported_grant_type', 'use authorization_code or refresh_token');
  }

  private async exchangeCode(form: Record<string, string>) {
    const { code, code_verifier: verifier, redirect_uri: redirectUri, client_id: clientId, resource } = form;
    if (!code || !verifier || !clientId) throw new OAuthError('invalid_request', 'code, code_verifier and client_id are required');
    if (!VERIFIER.test(verifier)) throw new OAuthError('invalid_grant', 'bad code_verifier');
    // Deleted (and committed) before anything is checked: the code is single use, also under concurrent requests, and a
    // failed attempt burns it, so a stolen code cannot be retried with guessed verifiers.
    const [row] = await this.db.authDb().delete(schema.oauthCode).where(eq(schema.oauthCode.codeHash, sha256(code))).returning();
    if (!row || row.expiresAt.getTime() <= Date.now()) throw new OAuthError('invalid_grant', 'unknown or expired code');
    if (row.clientId !== clientId) throw new OAuthError('invalid_grant', 'code was issued to another client');
    if (redirectUri !== undefined && redirectUri !== row.redirectUri) throw new OAuthError('invalid_grant', 'redirect_uri does not match');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    if (challenge.length !== row.codeChallenge.length || !timingSafeEqual(Buffer.from(challenge), Buffer.from(row.codeChallenge))) {
      throw new OAuthError('invalid_grant', 'code_verifier does not match');
    }
    if (resource && resource.replace(/\/+$/, '') !== (row.resource ?? this.resource)) throw new OAuthError('invalid_target', 'unknown resource');
    return this.db.authDb().transaction(async (tx) => {
      const [grant] = await tx.insert(schema.oauthGrant).values({
        clientId: row.clientId, userId: row.userId, contextFirmId: row.contextFirmId, contextSpId: row.contextSpId, scope: row.scope, resource: row.resource ?? this.resource,
      }).returning({ id: schema.oauthGrant.id });
      return this.issue(tx, grant!.id, row.scope);
    });
  }

  private async refresh(form: Record<string, string>) {
    const { refresh_token: refreshToken, client_id: clientId } = form;
    if (!refreshToken || !clientId) throw new OAuthError('invalid_request', 'refresh_token and client_id are required');
    const outcome = await this.db.authDb().transaction(async (tx) => {
      const [row] = await tx
        .select({ id: schema.oauthToken.id, usedAt: schema.oauthToken.usedAt, expiresAt: schema.oauthToken.expiresAt, grantId: schema.oauthGrant.id, clientId: schema.oauthGrant.clientId, revokedAt: schema.oauthGrant.revokedAt, scope: schema.oauthGrant.scope })
        .from(schema.oauthToken)
        .innerJoin(schema.oauthGrant, eq(schema.oauthGrant.id, schema.oauthToken.grantId))
        .where(and(eq(schema.oauthToken.tokenHash, sha256(refreshToken)), eq(schema.oauthToken.kind, 'REFRESH')))
        .for('update');
      if (!row || row.revokedAt || row.clientId !== clientId) return { error: 'unknown refresh token' } as const;
      if (row.usedAt) {
        // A rotated refresh token came back: someone holds a copy. The whole connection ends (OAuth 2.1 §4.3.1); the
        // revocation commits, the error is thrown after.
        await this.revokeGrant(tx, row.grantId);
        return { error: 'refresh token was already used' } as const;
      }
      if (row.expiresAt.getTime() <= Date.now()) return { error: 'refresh token expired' } as const;
      await tx.update(schema.oauthToken).set({ usedAt: new Date() }).where(eq(schema.oauthToken.id, row.id));
      // The access tokens of the old pair go too: only the newest pair is valid.
      await tx.delete(schema.oauthToken).where(and(eq(schema.oauthToken.grantId, row.grantId), eq(schema.oauthToken.kind, 'ACCESS')));
      return { tokens: await this.issue(tx, row.grantId, row.scope) } as const;
    });
    if (!outcome.tokens) throw new OAuthError('invalid_grant', outcome.error ?? 'refresh failed');
    return outcome.tokens;
  }

  private async issue(tx: Parameters<Parameters<ReturnType<Database['authDb']>['transaction']>[0]>[0], grantId: string, scope: string) {
    const access = opaque('spa_');
    const refresh = opaque('spr_');
    await tx.insert(schema.oauthToken).values([
      { grantId, kind: 'ACCESS', tokenHash: sha256(access), expiresAt: later(OAUTH_ACCESS_TTL_SECONDS) },
      { grantId, kind: 'REFRESH', tokenHash: sha256(refresh), expiresAt: later(OAUTH_REFRESH_TTL_SECONDS) },
    ]);
    return { access_token: access, token_type: 'Bearer', expires_in: OAUTH_ACCESS_TTL_SECONDS, refresh_token: refresh, scope };
  }

  private async revokeGrant(tx: Parameters<Parameters<ReturnType<Database['authDb']>['transaction']>[0]>[0], grantId: string): Promise<void> {
    await tx.update(schema.oauthGrant).set({ revokedAt: new Date() }).where(and(eq(schema.oauthGrant.id, grantId), isNull(schema.oauthGrant.revokedAt)));
    await tx.delete(schema.oauthToken).where(eq(schema.oauthToken.grantId, grantId));
  }

  /** RFC 7009: always 200. A refresh token ends its connection; an access token only itself. */
  async revoke(form: Record<string, string>): Promise<void> {
    const token = form['token'];
    if (!token) throw new OAuthError('invalid_request', 'token is required');
    await this.db.authDb().transaction(async (tx) => {
      const [row] = await tx.select({ id: schema.oauthToken.id, kind: schema.oauthToken.kind, grantId: schema.oauthToken.grantId })
        .from(schema.oauthToken).where(eq(schema.oauthToken.tokenHash, sha256(token)));
      if (!row) return;
      if (row.kind === 'REFRESH') await this.revokeGrant(tx, row.grantId);
      else await tx.delete(schema.oauthToken).where(eq(schema.oauthToken.id, row.id));
    });
  }

  // ── The resource server side ────────────────────────────────────────────────────────────────────

  /** The caller behind an access token, or null. A Better Auth session token is not an access token and gets null. */
  async authenticate(token: string): Promise<OAuthCaller | null> {
    const [row] = await this.db.authDb()
      .select({
        expiresAt: schema.oauthToken.expiresAt, grantId: schema.oauthGrant.id, revokedAt: schema.oauthGrant.revokedAt, lastUsedAt: schema.oauthGrant.lastUsedAt,
        firmId: schema.oauthGrant.contextFirmId, spId: schema.oauthGrant.contextSpId, resource: schema.oauthGrant.resource,
        userId: schema.user.id, email: schema.user.email, name: schema.user.name,
      })
      .from(schema.oauthToken)
      .innerJoin(schema.oauthGrant, eq(schema.oauthGrant.id, schema.oauthToken.grantId))
      .innerJoin(schema.user, eq(schema.user.id, schema.oauthGrant.userId))
      .where(and(eq(schema.oauthToken.tokenHash, sha256(token)), eq(schema.oauthToken.kind, 'ACCESS')));
    if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()) return null;
    if (row.resource && row.resource !== this.resource) return null;
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
      await this.db.authDb().update(schema.oauthGrant).set({ lastUsedAt: new Date() }).where(eq(schema.oauthGrant.id, row.grantId));
    }
    return { user: { id: row.userId, email: row.email, name: row.name }, context: { firmId: row.firmId, spId: row.spId }, grantId: row.grantId };
  }

  // ── Connected apps (account page) ───────────────────────────────────────────────────────────────

  async connections(ctx: UserContext): Promise<Connection[]> {
    const rows = await this.db.authDb()
      .select({ id: schema.oauthGrant.id, clientName: schema.oauthClient.name, firmId: schema.oauthGrant.contextFirmId, spId: schema.oauthGrant.contextSpId, createdAt: schema.oauthGrant.createdAt, lastUsedAt: schema.oauthGrant.lastUsedAt })
      .from(schema.oauthGrant)
      .innerJoin(schema.oauthClient, eq(schema.oauthClient.id, schema.oauthGrant.clientId))
      .where(and(
        eq(schema.oauthGrant.userId, ctx.user.id), isNull(schema.oauthGrant.revokedAt),
        // Only connections that can still be used: a live refresh token.
        sql`EXISTS (SELECT 1 FROM ${schema.oauthToken} t WHERE t.grant_id = ${schema.oauthGrant.id} AND t.kind = 'REFRESH' AND t.used_at IS NULL AND t.expires_at > now())`,
      ))
      .orderBy(sql`${schema.oauthGrant.createdAt} DESC`);
    if (rows.length === 0) return [];
    const contexts = await loadContexts(this.db, ctx.user.id);
    const spNames = await this.spNames(ctx.user.id, contexts.filter((c) => c.sp_id && rows.some((r) => r.spId === c.sp_id)));
    return rows.flatMap((r) => {
      const context = contexts.find((c) => c.firm_id === r.firmId && c.sp_id === r.spId);
      // A connection to a firm the user has left cannot work any more; it is not shown (and is revocable via the token endpoint).
      if (!context) return [];
      return [{
        id: r.id, client_name: r.clientName, firm_name: context.firm_name, sp_name: r.spId ? (spNames.get(r.spId) ?? null) : null,
        created_at: r.createdAt.toISOString(), last_used_at: r.lastUsedAt?.toISOString() ?? null,
      }];
    });
  }

  private async spNames(userId: string, contexts: Context[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const c of contexts) {
      const actor = { type: 'sp_user' as const, id: userId };
      const [row] = await this.db.runInScope({ firmId: c.firm_id, spId: c.sp_id!, actor }, (tx) => tx.select({ name: schema.sp.name }).from(schema.sp).where(eq(schema.sp.id, c.sp_id!)));
      if (row) names.set(c.sp_id!, row.name);
    }
    return names;
  }

  async revokeConnection(ctx: UserContext, id: string): Promise<void> {
    const grant = await this.db.authDb().transaction(async (tx) => {
      const [row] = await tx.update(schema.oauthGrant).set({ revokedAt: new Date() })
        .where(and(eq(schema.oauthGrant.id, id), eq(schema.oauthGrant.userId, ctx.user.id), isNull(schema.oauthGrant.revokedAt)))
        .returning({ firmId: schema.oauthGrant.contextFirmId, spId: schema.oauthGrant.contextSpId, clientId: schema.oauthGrant.clientId });
      if (!row) throw new AppError('NOT_FOUND');
      await tx.delete(schema.oauthToken).where(inArray(schema.oauthToken.grantId, [id]));
      return row;
    });
    const contexts = await loadContexts(this.db, ctx.user.id);
    const context = contexts.find((c) => c.firm_id === grant.firmId && c.sp_id === grant.spId);
    if (context) await this.audit(ctx, context, 'oauth.revoked', id, { client_id: grant.clientId });
  }
}
