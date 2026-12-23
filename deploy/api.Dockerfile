# API image (tech spec 01 §1.4). Build from the repository root:  docker build -f deploy/api.Dockerfile .
# The same image runs the release command (`pnpm --filter @sp/db db:migrate`), so migrations and code always match.
FROM node:24-slim AS base
ENV CI=true
# Same version as "packageManager" in package.json; installed globally so nothing is downloaded at runtime.
RUN npm install -g pnpm@9.15.0
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/email/package.json packages/email/
COPY packages/messages/package.json packages/messages/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter @sp/api... --filter @sp/db...

FROM base AS run
ENV NODE_ENV=production PORT=3000
COPY --from=deps /app/ ./
COPY tsconfig.base.json ./
COPY apps/api apps/api
COPY packages packages
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Node itself, not pnpm: pnpm answers the platform's SIGTERM with a failure status, and every deploy then reports the
# replaced container as crashed. From apps/api, where tsx resolves; pnpm --filter still finds the workspace above.
WORKDIR /app/apps/api
CMD ["node", "--import", "tsx", "src/main.ts"]
