import { createFileRoute } from '@tanstack/react-router';
import type { AuthorizeRequest } from '@sp/contracts';
import { ConsentPage } from '@/features/oauth/consent-page';

const KEYS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'scope', 'state', 'resource'] as const;

/** The OAuth authorization endpoint (tech spec 04 §4.6): an MCP client sends the user here; the query string is the request. */
export const Route = createFileRoute('/oauth/authorize')({
  validateSearch: (raw: Record<string, unknown>): AuthorizeRequest =>
    Object.fromEntries(KEYS.flatMap((k) => (typeof raw[k] === 'string' ? [[k, raw[k]]] : []))) as AuthorizeRequest,
  component: function Page() {
    return <ConsentPage request={Route.useSearch()} />;
  },
});
