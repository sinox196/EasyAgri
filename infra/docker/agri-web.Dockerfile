# syntax=docker/dockerfile:1.7
# EasyAgri web — Next.js standalone, build depuis la racine du dépôt :
#   docker build -f infra/docker/agri-web.Dockerfile -t easy/agri-web .
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages ./packages
COPY apps/easyagri/shared ./apps/easyagri/shared
COPY apps/easyagri/web ./apps/easyagri/web
RUN pnpm install --frozen-lockfile --filter @easy/agri-web...
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter "./packages/design-tokens" --filter "./packages/web-suite" --filter @easy/agri-shared build \
 && pnpm --filter @easy/agri-web build

FROM node:22-bookworm-slim AS runtime
# API_URL (lu à chaque requête par la route /api/v1) pointe vers l’API EasyAgri.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 API_URL=http://agri-api:4300
WORKDIR /app
COPY --from=build /repo/apps/easyagri/web/.next/standalone ./
COPY --from=build /repo/apps/easyagri/web/.next/static ./apps/easyagri/web/.next/static
COPY --from=build /repo/apps/easyagri/web/public ./apps/easyagri/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/easyagri/web/server.js"]
