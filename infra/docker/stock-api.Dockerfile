# syntax=docker/dockerfile:1.7
# EasyStock API — build depuis la racine du dépôt :
#   docker build -f infra/docker/stock-api.Dockerfile -t easy/stock-api .
# Image Debian complète : OpenSSL et certificats requis par le moteur Prisma.
FROM node:22-bookworm AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages ./packages
COPY platform/hub ./platform/hub
COPY apps/easystock/api ./apps/easystock/api
RUN pnpm install --frozen-lockfile --filter @easy/stock-api...
RUN pnpm --filter "./packages/shared" --filter "./packages/i18n" --filter "./packages/contracts" --filter "./packages/suite-node" --filter "./packages/import-kit" build \
 && pnpm --filter @easy/stock-api exec prisma generate \
 && pnpm --filter @easy/stock-api build
RUN pnpm --filter @easy/stock-api deploy --prod --legacy /out \
 && cp -r apps/easystock/api/dist /out/dist \
 && cd /out && npx prisma generate

FROM node:22-bookworm AS runtime
ENV NODE_ENV=production PORT=4000 HOST=0.0.0.0
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://localhost:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations en avant uniquement, idempotentes, puis démarrage.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
