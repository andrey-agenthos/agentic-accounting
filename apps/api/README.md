# @sp/api

## Read-only MCP server

`POST /mcp` is a Model Context Protocol endpoint (streamable HTTP, stateless, JSON responses). Its tools are
generated from the operation registry: an operation becomes a tool only when it is `read: true`, has
`mcp: { expose: true }` and a `firm` or `sp` scope. New read operations from other slices appear after you add the flag;
writes can never be exposed (`defineOperation` throws, and `src/mcp/mcp.tools.test.ts` fails if one slips through).
Tool names are the operation names with `_` (`customers.list` -> `customers_list`). Arguments are flat: the path
params (`spId`, `id`), `body` for list filters, and an optional `firm_id` when the user works in several firms.

Calls run as the signed-in user: same firm/SP access, permissions and RLS as the HTTP API, on the normal `app_user`
role in a `READ ONLY` transaction. Every call writes an audit event with `source = mcp` (denials too). Limit: 120
calls per user per minute.

### Connect a client

Authentication is a Better Auth session token sent as `Authorization: Bearer <token>` (cookies are ignored). The full
OAuth 2.1 flow of tech spec 04 §4.6 is not built yet; until then:

```bash
# 1. sign in and take the value of the sp.session_token cookie
curl -si -X POST http://localhost:3000/api/auth/sign-in -H 'content-type: application/json' \
  -d '{"email":"<user email>","password":"<password>"}' | grep -i 'set-cookie: sp.session_token'

# 2. register the server with Claude Code (any client with streamable HTTP + custom headers works)
claude mcp add --transport http sp http://localhost:3000/mcp --header "Authorization: Bearer <token>"
```

Session tokens expire after 12 h idle; sign in again to get a new one. Inspect with
`npx @modelcontextprotocol/inspector` (transport: Streamable HTTP, URL `http://localhost:3000/mcp`, add the header).

## Security and observability baseline

Code in `src/security`, audit writer in `src/platform/audit.ts`; deployment in `deploy/`, operations in `docs/runbook.md`.

- **Rate limits:** request hook, per IP (`RATE_LIMIT_GENERAL_PER_MIN`, `RATE_LIMIT_AUTH_PER_MIN` for sign-in) plus per account on sign-in. Off under `NODE_ENV=test` unless `RATE_LIMIT=on`. The `RateLimiter` port is in-process; Redis comes later.
- **Captcha:** `CaptchaVerifier` port (`off`, `stub` with token `pass`, `turnstile`). Sign-in demands `captcha_token` after `CAPTCHA_AFTER_FAILURES` failures per account or IP. `CaptchaGate.check('always', ...)` is the guard for sign-up, reset and resend when those operations exist.
- **Headers:** helmet-equivalent set on every response (`headers.ts`); the SPA's CSP is in `deploy/web/nginx.conf.template`.
- **Logs:** pino JSON, `request_id` everywhere, `firm_id`/`sp_id`/`actor`/`operation` on handled operations, PII and secrets redacted.
- **Errors:** `ErrorReporter` port; `SENTRY_DSN` turns on a minimal Sentry envelope client, otherwise no-op.
- **Audit chain:** `recordAudit` is the only writer. Per firm it serialises with an advisory lock, chains `seq`/`prev_hash`/`hash` and moves `audit_chain_head`. `verifyAuditChain` checks a firm; `AuditChainVerifier` checks all firms every 6 h. Any new audit insert must go through `recordAudit`.
- **Probes:** `GET /health` (liveness), `GET /ready` (database, 503 on failure).
