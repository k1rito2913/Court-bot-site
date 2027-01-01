# Образ сайта, собирается из корня монорепозитория:
#   docker build -f site/Dockerfile -t court-site .
# Chromium тут нет, листы рисует сервис render. Debian slim, а не Alpine: sharp и Prisma ставятся готовыми сборками
FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

FROM base AS deps
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/parser/package.json packages/parser/
COPY packages/core/package.json packages/core/
COPY packages/notifications/package.json packages/notifications/
COPY packages/db/package.json packages/db/
COPY packages/ui/package.json packages/ui/
COPY apps/bot/package.json apps/bot/
COPY apps/worker/package.json apps/worker/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY site/package.json site/
RUN npm ci -w @court/site --include-workspace-root

FROM deps AS build
COPY . .
# Адреса для rewrites в next.config.js считаются при сборке, поэтому передаём аргументами
ARG PANEL_INTERNAL_URL=""
ARG PUBLIC_WEB_URL=""
ARG CALENDAR_PUBLIC_URL=""
ENV PANEL_INTERNAL_URL=$PANEL_INTERNAL_URL PUBLIC_WEB_URL=$PUBLIC_WEB_URL CALENDAR_PUBLIC_URL=$CALENDAR_PUBLIC_URL
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build:site

FROM build AS pruned
RUN npm prune --omit=dev -w @court/site --include-workspace-root \
  && rm -rf node_modules/prisma node_modules/typescript site/.next/cache \
  && npm cache clean --force

FROM base AS runtime
ENV NODE_ENV=production
# Внутри контейнера слушаем всё, наружу порт публикуется только на 127.0.0.1
ENV SITE_HOST=0.0.0.0 SITE_PORT=3100
COPY --chown=node:node --from=pruned /app/node_modules ./node_modules
COPY --chown=node:node --from=pruned /app/packages ./packages
COPY --chown=node:node --from=pruned /app/site ./site
COPY --chown=node:node --from=pruned /app/package.json ./package.json
USER node
WORKDIR /app/site
EXPOSE 3100
CMD ["node", "scripts/start.cjs"]
