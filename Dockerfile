# syntax=docker/dockerfile:1
FROM node:25-alpine AS base
RUN apk add --no-cache openssl && corepack enable
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm exec prisma generate \
  && pnpm run build \
  && pnpm prune --prod

FROM base AS runner
# The commit, in traces and error reports.
ARG GIT_SHA=
ENV NODE_ENV=production PORT=5000 GIT_SHA=$GIT_SHA
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
USER node
EXPOSE 5000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health/live || exit 1
# Apply pending migrations, then serve. Badges are synced on boot.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/main"]
