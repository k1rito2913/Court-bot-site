# Развёртывание

Два сценария: сначала поднять систему на своём ПК так, чтобы войти мог любой,
потом перенести её на сервер с доменом. Второй шаг не переделывает первый —
меняются только адреса и место, где всё крутится.

## Как устроен запуск

Процессов четыре, и они независимы; пятый — браузер рендера листов:

| Процесс | Что делает | Без чего не встанет |
|---|---|---|
| `api` | HTTP: панель и её API | `SESSION_SECRET`, база |
| `bot` | Discord: команды, кнопки, embed'ы | `DISCORD_BOT_TOKEN`, база |
| `worker` | Сроки ответа, рассылка уведомлений | база, Redis |
| `site` | Общий сайт суда (Next.js) | `SESSION_SECRET`, база, собранные пакеты `@court/*` |
| `render` | Chromium для листов актов и ордеров (`playwright run-server`) | — (сайт может запускать браузер и сам) |

**В продакшене панель раздаёт сам `api`** — отдельного веб-сервера для
фронтенда не нужно. Это не только удобство: панель и API оказываются на одном
origin, поэтому cookie сессии не кросс-сайтовая, и не нужны ни CORS, ни
ослабление SameSite. Режим включается сам, если собрана `apps/web/dist`.

Vite на порту 5173 — только для разработки.

---

# Часть 1. Локально, но доступно всем

Домашний ПК не имеет публичного адреса, а Discord OAuth требует адрес,
на который он вернёт пользователя после входа. Пробрасывать порт на роутере
не нужно и не стоит: туннель поднимает исходящее соединение, домашний IP
наружу не попадает, а сертификат выдаётся автоматически.

## 1. Инфраструктура

```bash
docker compose up -d          # postgres:5432 и redis:6379
```

## 2. Конфигурация

```bash
cp .env.example .env
```

Заполнить:

```ini
DISCORD_BOT_TOKEN=...         # Developer Portal → Bot → Reset Token
DISCORD_CLIENT_ID=...         # → General Information → Application ID
DISCORD_CLIENT_SECRET=...     # → OAuth2 → Client Secret

DATABASE_URL=postgresql://court:court@localhost:5432/court_bot
REDIS_URL=redis://localhost:6379

SESSION_SECRET=...            # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
RENDER_SECRET=...             # та же команда: подпись ссылок рендера между панелью и сайтом

SYSTEM_ADMIN_DISCORD_IDS=ваш_discord_id
```

`SYSTEM_ADMIN_DISCORD_IDS` — обязательно хотя бы один: это те, кто входит
в панель независимо от ролей. Без него в свежую систему некому зайти и некому
назначить лидера: владелец Discord-сервера сам по себе прав не получает.

Проверить, чего не хватает:

```bash
npm run doctor
```

## 3. Сборка и база

```bash
npm ci                  # корень, пакеты, приложения и сайт — один lock-файл
npm run db:generate     # клиент Prisma — до компиляции, типы берутся из него
npm run db:migrate      # схема целиком, ручных шагов после неё нет
npm run build:all       # пакеты и приложения, панель, сайт
```

## 4. Туннель

```bash
winget install Cloudflare.cloudflared      # или scoop install cloudflared
cloudflared tunnel --url http://localhost:3001
```

Команда напечатает адрес вида `https://random-words-1234.trycloudflare.com`.
Окно не закрывать — туннель живёт, пока она работает.

## 5. Адреса в конфигурации

В `.env` подставить выданный адрес:

```ini
PUBLIC_WEB_URL=https://random-words-1234.trycloudflare.com
OAUTH_REDIRECT_URI=https://random-words-1234.trycloudflare.com/api/auth/discord/callback
```

`Secure` у cookie включится сам, потому что адрес по https.

## 6. Discord

Developer Portal → приложение → **OAuth2 → Redirects** → добавить **ровно**
значение `OAUTH_REDIRECT_URI`. Discord сверяет его посимвольно; чаще всего
расходятся слэш на конце и `http` против `https`.

Проверить себя просто: `api` печатает этот адрес в лог при старте строкой
«Redirect URI для OAuth2». Что в логе — то и в портале.

## 7. Запуск

Отдельные окна терминала:

```bash
npm run start:api
npm run start:bot
npm run start:worker
npm run start:site      # если нужен общий сайт; для листов — npx playwright install chromium
```

Теперь любой открывает `PUBLIC_WEB_URL` и входит через Discord. Права в панели
определяются ролями на Discord-сервере; вы попадаете туда как системный
администратор по своему ID.

## Чего ждать от этого режима

Бесплатный туннель выдаёт **новый адрес при каждом перезапуске** — значит,
каждый раз править `.env` и список в Developer Portal. Если это надоест,
Cloudflare умеет именованный туннель на вашем домене, адрес у него постоянный:

```bash
cloudflared tunnel login
cloudflared tunnel create court
cloudflared tunnel route dns court court.вашдомен.ru
cloudflared tunnel run --url http://localhost:3001 court
```

Остальное очевидно: выключенный или уснувший ПК означает, что панель
недоступна и бот офлайн. Это режим для проверки и демонстрации, не для
постоянной работы.

---

# Часть 2. Перенос на сервер

## Что нужно

VPS с Ubuntu 22.04+, 2 vCPU и 4 ГБ памяти — с запасом. Домен, направленный
A-записью на IP сервера. Docker с плагином compose.

## 1. Код и конфигурация

```bash
git clone <репозиторий> /opt/court && cd /opt/court
cp .env.example .env
```

Отличия `.env` от локального:

```ini
NODE_ENV=production
PUBLIC_WEB_URL=https://court.вашдомен.ru
OAUTH_REDIRECT_URI=https://court.вашдомен.ru/api/auth/discord/callback

# Имена сервисов compose, а не localhost: контейнеры видят друг друга по ним
DATABASE_URL=postgresql://court:ПАРОЛЬ@postgres:5432/court_bot
REDIS_URL=redis://redis:6379
POSTGRES_PASSWORD=ПАРОЛЬ
```

`localhost` в `DATABASE_URL` внутри контейнера означает сам контейнер —
самая частая ошибка при переезде. Пароль в `DATABASE_URL` и
`POSTGRES_PASSWORD` должен совпадать.

Токены и ключи переносятся как есть. `SESSION_SECRET` лучше тот же — иначе все выйдут
из панели и сайта (сессии в базе, но подпись cookie другая). Если в старом `.env` остались
`ENCRYPTION_KEY` и `PARSER_HTTP_TIMEOUT_MS` — их можно удалить, они больше не используются.

## 2. Запуск

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

Compose поднимает Postgres и Redis, один раз прогоняет миграции сервисом
`migrate` и только после его успешного завершения стартует `api`, `bot`,
`worker` и `site`, а рядом — браузер рендера `render`. У трёх первых образ общий
(`Dockerfile`), у сайта свой (`site/Dockerfile`).

`api` опубликован на `127.0.0.1:3001`, `site` — на `127.0.0.1:3100`: наружу их выставляет
прокси. `render` портов не публикует вовсе: он в отдельной внутренней сети `render`, где
кроме него только сайт, — без доступа к базе и в интернет.

Состояние контейнеров видно в `docker compose ps` (колонка STATUS: `healthy`/`unhealthy`):
API проверяется по `/api/ready`, бот и воркер — по свежести сигнала «я жив» в базе (бот ещё
и по подключению к Discord), сайт — по странице входа. Сам Docker unhealthy-контейнер не
перезапускает; если нужно — необязательный сервис `autoheal`:

```bash
docker compose -f docker-compose.prod.yml --profile autoheal up -d
```

Ему нужен `docker.sock` — фактически права root на хосте, поэтому он выключен по умолчанию.

## 3. Домен и HTTPS

Caddy берёт сертификат Let's Encrypt сам и продлевает его без напоминаний.
`/etc/caddy/Caddyfile`:

```
court.вашдомен.ru {
    reverse_proxy 127.0.0.1:3001
}

# Общий сайт — на своём домене (SITE_PUBLIC_URL)
sud.вашдомен.ru {
    reverse_proxy 127.0.0.1:3100
}
```

```bash
apt install caddy && systemctl reload caddy
```

Если привычнее nginx — `proxy_pass http://127.0.0.1:3001;` плюс `certbot
--nginx`. Результат тот же, шагов больше.

HTTPS здесь не украшение: `PUBLIC_WEB_URL` по https включает флаг `Secure`
у cookie, и по http браузер её просто не сохранит — вход зациклится.

## 4. Discord

В Developer Portal добавить новый `OAUTH_REDIRECT_URI` с доменом и адрес возврата сайта
`https://sud.вашдомен.ru/api/auth/discord/callback` (или `SITE_OAUTH_REDIRECT_URI`). Старый
адрес туннеля можно удалить — или оставить, Discord допускает несколько.

## 5. Проверка

```bash
curl https://court.вашдомен.ru/api/ready      # {"status":"HEALTHY"}
docker compose -f docker-compose.prod.yml ps  # у всех сервисов — healthy
docker compose -f docker-compose.prod.yml logs -f api bot worker site
```

---

# Часть 3. Общий сайт

Сайт — папка `site/`, рабочее пространство того же монорепозитория: одна установка
зависимостей, одна база, те же пакеты `@court/*`, та же сессия, что у панели.

## В Docker

Уже входит в `docker-compose.prod.yml` (сервисы `site` и `render`). В `.env` дополнительно:

```ini
SITE_PUBLIC_URL=https://sud.вашдомен.ru
COURT_GUILD_ID=ID_discord_сервера_суда          # один или несколько через запятую
# Общий домен cookie сайта, календаря и панели, если они на поддоменах одного домена:
# на нём общая сессия, выбранная тема и сигнал о смене фона «67»
SESSION_COOKIE_DOMAIN=.вашдомен.ru
```

Адреса для прокси сайта к панели (`PANEL_INTERNAL_URL`, по умолчанию `http://api:3001`),
к браузеру рендера (`RENDER_BROWSER_WS=ws://render:3200/`) и обратно
(`RENDER_BASE_URL=http://site:3100`) compose подставляет сам. `PANEL_INTERNAL_URL`,
`PUBLIC_WEB_URL` и `CALENDAR_PUBLIC_URL` Next.js учитывает при сборке: после их смены —
`docker compose -f docker-compose.prod.yml up -d --build site`.

## Без Docker

```bash
npm run build:site                      # пакеты @court/* (tsc --build) и Next.js
npx playwright install --with-deps chromium
npm run start:site                      # 127.0.0.1:3100; другой адрес — SITE_HOST / SITE_PORT
```

Сайт запускайте от обычного пользователя, не от root: тогда Chromium работает с песочницей.
Либо поднимите отдельный браузер (`docker build -f site/render.Dockerfile -t court-render .`,
`docker run --init -p 127.0.0.1:3200:3200 court-render`) и укажите `RENDER_BROWSER_WS`.

---

# Дальше

## Резервные копии

```bash
npm run db:backup                    # backups/court-bot-<дата>.dump
npm run db:restore -- <файл> --confirm
```

Восстановление разрушительное, поэтому требует `--confirm` и само проверяет
архив перед тем, как что-то удалять. Раз в сутки по расписанию:

```
0 4 * * * cd /opt/court && /usr/bin/npm run db:backup >> /var/log/court-backup.log 2>&1
```

Копии складывать не только на тот же диск: сервер теряется целиком вместе
с ними.

## Обновление

```bash
cd /opt/court
git pull                 # или распаковать архив поверх
npm run check:stale      # файлы прежних версий: распаковка их не удаляет
npm run check:stale -- --fix
docker compose -f docker-compose.prod.yml up -d --build
```

Без Docker после `git pull`: `npm ci`, `npm run db:generate`, `npm run db:migrate`,
`npm run build:all` и перезапуск `api`, `bot`, `worker`, `site`.

Миграции применит сервис `migrate` при старте. Перед обновлением, меняющим
данные, — бэкап.

## Если что-то не работает

| Симптом | Где смотреть |
|---|---|
| «Недействительный URI перенаправления» | `OAUTH_REDIRECT_URI` в `.env` против списка в Developer Portal — посимвольно |
| Вход зацикливается | панель по http при `Secure`-cookie: проверить, что `PUBLIC_WEB_URL` начинается с https |
| Панель открывается, API отвечает 404 | не собрана `apps/web/dist` — `npm run build:all` |
| Бот офлайн, API работает | токен: `docker compose logs bot` |
| Уведомления не уходят | `worker` и Redis: `docker compose logs worker`, плюс вкладка «Уведомления» в панели |
| Контейнер `unhealthy` | `docker inspect --format '{{json .State.Health}}' <контейнер>` — последний вывод проверки |
| Листы актов не рисуются | `docker compose logs render site`; версии Playwright у сайта и `render` должны совпадать |

Подробности по отдельным темам — в `SETUP.md`.
