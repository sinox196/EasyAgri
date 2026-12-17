# syntax=docker/dockerfile:1.7
# EasyRH web — Next.js standalone, build depuis la racine du dépôt :
#   docker build -f infra/docker/rh-web.Dockerfile -t easy/rh-web .
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages ./packages
COPY apps/easyrh/shared ./apps/easyrh/shared
COPY apps/easyrh/web ./apps/easyrh/web
RUN pnpm install --frozen-lockfile --filter @easy/rh-web...
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter "./packages/design-tokens" --filter "./packages/web-suite" --filter @easy/rh-shared build \
 && pnpm --filter @easy/rh-web build

FROM node:22-bookworm-slim AS runtime
# API_URL (lu à chaque requête par la route /api/v1) pointe vers l'API EasyRH.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 API_URL=http://rh-api:4200
WORKDIR /app
COPY --from=build /repo/apps/easyrh/web/.next/standalone ./
COPY --from=build /repo/apps/easyrh/web/.next/static ./apps/easyrh/web/.next/static
COPY --from=build /repo/apps/easyrh/web/public ./apps/easyrh/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/easyrh/web/server.js"]
