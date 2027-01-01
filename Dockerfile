# Один образ для бота, воркера и API, отличается только команда запуска
FROM node:22-alpine AS base
WORKDIR /app
RUN apk add --no-cache openssl

FROM base AS deps
COPY package.json package-lock.json* ./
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
# Сайт тут не ставим, у него свой образ (site/Dockerfile), но package.json нужен для lock-файла
COPY site/package.json site/
RUN npm ci -w @court/api -w @court/bot -w @court/worker -w @court/web --include-workspace-root

FROM deps AS build
COPY . .
# Клиент Prisma нужен до компиляции, из него берутся типы
RUN npx prisma generate
RUN npx tsc --build
RUN npm run build -w @court/web

# Только рантайм-зависимости. Prisma CLI и TypeScript npm оставляет как peer-зависимости, удаляем руками
FROM build AS pruned
RUN npm prune --omit=dev -w @court/api -w @court/bot -w @court/worker -w @court/web --include-workspace-root \
  && rm -rf node_modules/prisma node_modules/typescript \
  && npm cache clean --force

# Миграции гоняются из стадии build (там есть Prisma CLI), в runtime его нет
FROM base AS runtime
ENV NODE_ENV=production
COPY --chown=node:node --from=pruned /app/node_modules ./node_modules
COPY --chown=node:node --from=pruned /app/packages ./packages
COPY --chown=node:node --from=pruned /app/apps ./apps
COPY --chown=node:node --from=pruned /app/package.json ./package.json
USER node

# Что запускать, задаёт command в docker-compose
CMD ["node", "apps/api/dist/src/index.js"]
