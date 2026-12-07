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
