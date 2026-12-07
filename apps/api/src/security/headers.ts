import type { Env } from '../env';

/**
 * Helmet-equivalent headers for the API (JSON only, so the CSP is the strictest one). The web app's CSP lives in
 * `deploy/web/nginx.conf`, because the SPA host serves it, not the API (tech spec 10 §10.4).
 */
export function securityHeaders(env: Pick<Env, 'NODE_ENV'>): Record<string, string> {
  return {
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-site',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'x-dns-prefetch-control': 'off',
    'x-permitted-cross-domain-policies': 'none',
    ...(env.NODE_ENV === 'production' ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
  };
}
