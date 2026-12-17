# syntax=docker/dockerfile:1.7
# EasyPaie web — Next.js standalone, build depuis la racine du dépôt :
#   docker build -f infra/docker/paie-web.Dockerfile -t easy/paie-web .
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages ./packages
COPY apps/easypaie/shared ./apps/easypaie/shared
COPY apps/easypaie/web ./apps/easypaie/web
RUN pnpm install --frozen-lockfile --filter @easy/paie-web...
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter "./packages/design-tokens" --filter "./packages/web-suite" --filter @easy/paie-shared build \
 && pnpm --filter @easy/paie-web build

FROM node:22-bookworm-slim AS runtime
# API_URL (lu à chaque requête par la route /api/v1) pointe vers l’API EasyPaie.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 API_URL=http://paie-api:4400
WORKDIR /app
COPY --from=build /repo/apps/easypaie/web/.next/standalone ./
COPY --from=build /repo/apps/easypaie/web/.next/static ./apps/easypaie/web/.next/static
COPY --from=build /repo/apps/easypaie/web/public ./apps/easypaie/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/easypaie/web/server.js"]
