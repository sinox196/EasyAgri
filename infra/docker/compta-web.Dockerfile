# syntax=docker/dockerfile:1.7
# EasyCompta web — Next.js standalone, build depuis la racine du dépôt :
#   docker build -f infra/docker/compta-web.Dockerfile -t easy/compta-web .
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages ./packages
COPY apps/easycompta/shared ./apps/easycompta/shared
COPY apps/easycompta/web ./apps/easycompta/web
RUN pnpm install --frozen-lockfile --filter @easy/compta-web...
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter "./packages/design-tokens" --filter "./packages/web-suite" --filter @easy/compta-shared build \
 && pnpm --filter @easy/compta-web build

FROM node:22-bookworm-slim AS runtime
# API_URL (lu à chaque requête par la route /api/v1) pointe vers l’API EasyCompta.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 API_URL=http://compta-api:4500
WORKDIR /app
COPY --from=build /repo/apps/easycompta/web/.next/standalone ./
COPY --from=build /repo/apps/easycompta/web/.next/static ./apps/easycompta/web/.next/static
COPY --from=build /repo/apps/easycompta/web/public ./apps/easycompta/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/easycompta/web/server.js"]
