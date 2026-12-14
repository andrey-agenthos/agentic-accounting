# Static web build served by nginx with the security headers and CSP of deploy/web/nginx.conf.template.
# Build from the repository root:  docker build -f deploy/web.Dockerfile .
FROM node:24-slim AS build
ENV CI=true
# Same version as "packageManager" in package.json; installed globally so nothing is downloaded at runtime.
RUN npm install -g pnpm@9.15.0
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter @sp/web... && pnpm --filter @sp/web build
# The SPA has one inline script (theme flash guard); its hash goes into the CSP so `unsafe-inline` is never needed.
RUN node deploy/web/csp-hash.mjs apps/web/dist/index.html > /tmp/csp-hash \
 && sed -i "s|__INLINE_SCRIPT_HASH__|$(cat /tmp/csp-hash)|" deploy/web/nginx.conf.template

FROM nginx:1.27-alpine
# nginx substitutes ${PORT}, ${API_UPSTREAM} and ${NGINX_LOCAL_RESOLVERS} from the environment at start (Railway sets PORT).
# The entrypoint fills NGINX_LOCAL_RESOLVERS from /etc/resolv.conf, so the API host is looked up again after it redeploys.
ENV PORT=8080 API_UPSTREAM=http://api.railway.internal:3000 NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 \
    NGINX_ENVSUBST_FILTER='^(PORT|API_UPSTREAM|NGINX_LOCAL_RESOLVERS)$'
COPY --from=build /app/deploy/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
