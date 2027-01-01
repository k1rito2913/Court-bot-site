<div align="center">

# ⚖️ SA Court

**Система учёта обращений в суд для GTA 5 RP**

Форум → база → Discord. Веб-панель для руководства и сайт для состава суда.

![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Discord.js](https://img.shields.io/badge/discord.js-5865F2?logo=discord&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-000000?logo=nextdotjs&logoColor=white)

</div>

---

## Возможности

- **Парсер форума** — новые темы и сообщения с XenForo попадают в систему сами
- **Discord-бот** — карточки обращений, назначения, статусы, доски состава и занятости
- **Заседания** — назначение, перенос и отмена с проверкой зала и сроков, публичный календарь
- **Сроки и напоминания** — предупреждения о просрочке и простое
- **Веб-панель** — состав, доступы, статусы, экономика и KPI, статистика, журнал действий с восстановлением
- **Сайт суда** — акты и ордера с рендером листов, реестр, досье, документооборот
- **Один вход** — авторизация через Discord, общая сессия для панели и сайта

## Стек

| | |
|---|---|
| Бэкенд | Node.js, TypeScript, Fastify, Prisma 7, PostgreSQL, BullMQ + Redis |
| Discord | discord.js |
| Фронтенд | React + Vite (панель), Next.js (сайт), Tailwind 4 |
| Рендер | Playwright (Chromium) |

## Структура

```
apps/
  bot        Discord-бот
  worker     парсер, сроки, доставка уведомлений
  api        API веб-панели, в проде отдаёт и саму панель
  web        веб-панель
site/        сайт суда
packages/
  core           бизнес-логика и права
  db             Prisma-схема, миграции, репозитории
  notifications  embed'ы и синхронизация с Discord
  parser         адаптер форума
  shared         окружение, логгер, общие правила
  ui             общая палитра и компоненты панели и сайта
```

## Быстрый старт

```bash
docker compose up -d        # PostgreSQL и Redis
cp .env.example .env        # заполнить, проверка: npm run doctor
npm install
npm run db:generate
npm run db:migrate
npm run db:seed
```

Запуск, каждый в своём терминале:

```bash
npm run dev:bot
npm run dev:worker
npm run dev:api
npm run dev:web             # панель: http://localhost:5173
npm run build:packages && npm run dev -w @court/site   # сайт: http://localhost:3100
```

## Продакшен

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

Или без Docker:

```bash
npm ci
npm run build:all
npm run db:migrate
```

Затем каждый процесс отдельно (или через systemd / pm2):

```bash
npm run start:api
npm run start:bot
npm run start:worker
npm run start:site
```

API и сайт по умолчанию слушают только `127.0.0.1`, снаружи их открывает прокси с HTTPS.

## Проверки

```bash
npm run typecheck
npm run lint
npm test
```

## Бэкап

```bash
npm run db:backup -- ./backups/court-bot.dump
npm run db:restore -- ./backups/court-bot.dump --confirm
```

## Документация

| | |
|---|---|
| [SETUP.md](SETUP.md) | установка и первые шаги |
| [docs/DEPLOY.md](docs/DEPLOY.md) | развёртывание |
| [site/README.md](site/README.md) | сайт суда |
| [docs/forum.md](docs/forum.md) | разметка форума |
| [CHANGELOG.md](CHANGELOG.md) | история изменений |
