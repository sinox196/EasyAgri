# syntax=docker/dockerfile:1.7
# EasyPaie API — build depuis la racine du dépôt :
#   docker build -f infra/docker/paie-api.Dockerfile -t easy/paie-api .
# Image Debian complète : OpenSSL et certificats requis par le moteur Prisma.
FROM node:22-bookworm AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages ./packages
COPY platform/hub ./platform/hub
COPY apps/easypaie/shared ./apps/easypaie/shared
COPY apps/easypaie/api ./apps/easypaie/api
RUN pnpm install --frozen-lockfile --filter @easy/paie-api...
RUN pnpm --filter "./packages/contracts" --filter "./packages/suite-node" --filter "./packages/import-kit" --filter @easy/paie-shared build \
 && pnpm --filter @easy/paie-api exec prisma generate \
 && pnpm --filter @easy/paie-api build
# Le client Prisma d’EasyPaie est généré dans generated/ (à côté de dist/), pas dans node_modules.
RUN pnpm --filter @easy/paie-api deploy --prod --legacy /out \
 && cp -r apps/easypaie/api/dist /out/dist \
 && cd /out && npx prisma generate

FROM node:22-bookworm AS runtime
ENV NODE_ENV=production PORT=4400 HOST=0.0.0.0
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 4400
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://localhost:4400/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations en avant uniquement, idempotentes, puis démarrage.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
