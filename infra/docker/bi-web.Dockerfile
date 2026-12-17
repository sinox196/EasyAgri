# syntax=docker/dockerfile:1.7
# EasyBI web — Next.js standalone, build depuis la racine du dépôt :
#   docker build -f infra/docker/bi-web.Dockerfile -t easy/bi-web .
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages ./packages
COPY apps/easybi/shared ./apps/easybi/shared
COPY apps/easybi/web ./apps/easybi/web
RUN pnpm install --frozen-lockfile --filter @easy/bi-web...
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter "./packages/design-tokens" --filter "./packages/web-suite" --filter @easy/bi-shared build \
 && pnpm --filter @easy/bi-web build

FROM node:22-bookworm-slim AS runtime
# API_URL (lu à chaque requête par la route /api/v1) pointe vers l’API EasyBI.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 API_URL=http://bi-api:4600
WORKDIR /app
COPY --from=build /repo/apps/easybi/web/.next/standalone ./
COPY --from=build /repo/apps/easybi/web/.next/static ./apps/easybi/web/.next/static
COPY --from=build /repo/apps/easybi/web/public ./apps/easybi/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/easybi/web/server.js"]
