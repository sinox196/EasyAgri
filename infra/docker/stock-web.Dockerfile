# syntax=docker/dockerfile:1.7
# EasyStock web — Next.js standalone, build depuis la racine du dépôt :
#   docker build -f infra/docker/stock-web.Dockerfile -t easy/stock-web .
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages ./packages
COPY apps/easystock/web ./apps/easystock/web
RUN pnpm install --frozen-lockfile --filter @easy/stock-web...
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter "./packages/shared" --filter "./packages/i18n" --filter "./packages/design-tokens" --filter "./packages/web-suite" --filter "./packages/api-client" build \
 && pnpm --filter @easy/stock-web build

FROM node:22-bookworm-slim AS runtime
# API_URL (lu à chaque requête par la route /api/v1) pointe vers l'API EasyStock.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 API_URL=http://stock-api:4000
WORKDIR /app
COPY --from=build /repo/apps/easystock/web/.next/standalone ./
COPY --from=build /repo/apps/easystock/web/.next/static ./apps/easystock/web/.next/static
COPY --from=build /repo/apps/easystock/web/public ./apps/easystock/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/easystock/web/server.js"]
