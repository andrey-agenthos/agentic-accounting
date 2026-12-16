import { z } from 'zod';
import { IdSchema } from './common';
import { ContextSchema } from './auth';
import { defineOperation } from './operation';

/**
 * OAuth 2.1 + PKCE for the read-only MCP endpoint (tech spec 04 §4.6). The protocol endpoints (`/.well-known/*`,
 * `/api/oauth/register|token|revoke`) speak RFC 6749 and live outside the operation registry; these operations are what
 * the web app's consent screen and the account page call with the normal session cookie.
 */
export const OAUTH_SCOPE = 'mcp:read';
export const OAUTH_CODE_TTL_SECONDS = 10 * 60;
export const OAUTH_ACCESS_TTL_SECONDS = 60 * 60;
export const OAUTH_REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

const param = z.string().max(2048).optional();

/** The query string of `/oauth/authorize` as the client sent it; checked by the service, so a bad one is OAUTH_REQUEST_INVALID. */
export const AuthorizeRequestSchema = z.object({
  response_type: param,
  client_id: param,
  redirect_uri: param,
  code_challenge: param,
  code_challenge_method: param,
  scope: param,
  state: param,
  resource: param,
});
export type AuthorizeRequest = z.infer<typeof AuthorizeRequestSchema>;

export const AuthorizePreviewSchema = z.object({
  client_name: z.string(),
  /** Where the user goes back to; shown so a look-alike app name cannot hide the real destination. */
  redirect_origin: z.string(),
  /** The contexts the connection may be bound to; the active one first. */
  contexts: z.array(ContextSchema),
});
export type AuthorizePreview = z.infer<typeof AuthorizePreviewSchema>;

export const AuthorizeDecisionSchema = AuthorizeRequestSchema.extend({
  approve: z.boolean(),
  firm_id: IdSchema.optional(),
  sp_id: IdSchema.nullable().optional(),
});

export const ConnectionSchema = z.object({
  id: IdSchema,
  client_name: z.string(),
  firm_name: z.string(),
  sp_name: z.string().nullable(),
  created_at: z.string(),
  last_used_at: z.string().nullable(),
});
export type Connection = z.infer<typeof ConnectionSchema>;

export const oauthAuthorizePreview = defineOperation({
  name: 'oauth.authorize_preview', method: 'POST', path: '/oauth/authorize/preview', scope: 'user',
  body: AuthorizeRequestSchema, output: AuthorizePreviewSchema, read: true, errors: ['UNAUTHENTICATED', 'OAUTH_REQUEST_INVALID', 'FORBIDDEN'],
});
export const oauthAuthorizeDecide = defineOperation({
  name: 'oauth.authorize_decide', method: 'POST', path: '/oauth/authorize/decide', scope: 'user',
  body: AuthorizeDecisionSchema, output: z.object({ redirect_to: z.string() }), read: false,
  errors: ['UNAUTHENTICATED', 'OAUTH_REQUEST_INVALID', 'FORBIDDEN'], events: ['oauth.granted'],
});
export const oauthConnectionsList = defineOperation({
  name: 'oauth.connections_list', method: 'GET', path: '/me/connections', scope: 'user',
  output: z.object({ items: z.array(ConnectionSchema) }), read: true, errors: ['UNAUTHENTICATED'],
});
export const oauthConnectionsRevoke = defineOperation({
  name: 'oauth.connections_revoke', method: 'POST', path: '/me/connections/:id/revoke', scope: 'user',
  params: z.object({ id: IdSchema }), output: z.object({ ok: z.literal(true) }), read: false, errors: ['UNAUTHENTICATED', 'NOT_FOUND'],
  events: ['oauth.revoked'],
});
