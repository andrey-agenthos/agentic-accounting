import { oauthAuthorizeDecide, oauthAuthorizePreview, oauthConnectionsList, oauthConnectionsRevoke, type AuthorizeRequest } from '@sp/contracts';
import { api } from './client';

/** The consent screen of an MCP client's OAuth flow and the account page's list of connected apps (tech spec 04 §4.6). */
export const previewAuthorization = (request: AuthorizeRequest) => api.call(oauthAuthorizePreview, { body: request });
export const decideAuthorization = (request: AuthorizeRequest, decision: { approve: boolean; firm_id?: string; sp_id?: string | null }) =>
  api.call(oauthAuthorizeDecide, { body: { ...request, ...decision } });
export const fetchConnections = () => api.call(oauthConnectionsList, {}).then((r) => r.items);
export const revokeConnection = (id: string) => api.call(oauthConnectionsRevoke, { params: { id } });
