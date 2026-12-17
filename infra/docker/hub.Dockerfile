# syntax=docker/dockerfile:1.7
# EasyHub — bus d'événements local :
#   docker build -f infra/docker/hub.Dockerfile -t easy/hub .
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY platform/hub ./platform/hub
RUN pnpm install --frozen-lockfile --filter @easy/hub...
RUN pnpm --filter @easy/contracts build && pnpm --filter @easy/hub build
RUN pnpm --filter @easy/hub deploy --prod --legacy /out && cp -r platform/hub/dist /out/dist

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=4100 HOST=0.0.0.0
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://localhost:4100/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
