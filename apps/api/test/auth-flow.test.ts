import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { sha256 } from "@court/shared";
import { disconnectPrisma, getPrisma, seedServerDefaults } from "@court/db";
import { SessionService } from "../src/auth/session";
import { SESSION_COOKIE } from "../src/auth/cookies";
import type { AppContext } from "../src/context";
import { buildServer } from "../src/server";

// Авторизация на реальной базе.
const DATABASE_URL = process.env.TEST_DATABASE_URL;

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as import("@court/shared").Logger;

const discordStub = {
  fetchUser: async () => null,
  directory: async () => null,
  channelGuildId: async () => null,
} as unknown as AppContext["discord"];

describe("Авторизация: полный цикл", { skip: DATABASE_URL ? false : "нужна TEST_DATABASE_URL (PostgreSQL)" }, () => {
  let prisma: ReturnType<typeof getPrisma>;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let sessions: SessionService;
  let userId = "";
  let serverId = "";

  const env = {
    isProduction: false,
    corsOrigins: [],
    PUBLIC_WEB_URL: "http://localhost:5173",
    SESSION_SECRET: "x".repeat(32),
    SESSION_TTL_HOURS: 720,
    systemAdminDiscordIds: ["555000111222333444"],
    DISCORD_CLIENT_ID: "app",
    sessionCookie: { secure: false, sameSite: "lax" as const },
  } as unknown as AppContext["env"];

  before(async () => {
    prisma = getPrisma(DATABASE_URL!);
    await prisma.$executeRawUnsafe('TRUNCATE "servers", "users" RESTART IDENTITY CASCADE');

    const server = await prisma.server.create({
      data: { discordGuildId: "900900900900900900", name: "Тестовый суд" },
    });
    serverId = server.id;
    await seedServerDefaults(prisma, serverId);

    const user = await prisma.user.create({
      data: { discordUserId: "555000111222333444", username: "dev", isDeveloper: true },
    });
    userId = user.id;

    sessions = new SessionService(prisma, 720);

    app = await buildServer({
      prisma,
      env,
      logger: silentLogger,
      sessions,
      oauth: {} as AppContext["oauth"],
      sync: {} as AppContext["sync"],
      cases: {} as AppContext["cases"],
      approvals: {} as AppContext["approvals"],
      messenger: {} as AppContext["messenger"],
      delivery: {} as AppContext["delivery"],
      recovery: {} as AppContext["recovery"],
      discord: discordStub,
      journal: { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as AppContext["journal"],
    });
  });

  after(async () => {
    await app.close();
    await disconnectPrisma();
  });

  const loginCookie = async (forUserId: string = userId): Promise<string> =>
    `${SESSION_COOKIE}=${await sessions.create(forUserId, {})}`;

  it("без сессии защищённые данные недоступны", async () => {
    const res = await app.inject({ method: "GET", url: "/api/auth/me" });
    assert.equal(res.statusCode, 401);
  });

  it("вход по одноразовому коду из бота убран", async () => {
    const res = await app.inject({ method: "GET", url: "/api/auth/token?code=anything" });
    assert.equal(res.statusCode, 404);
  });

  it("сессия переживает перезагрузку страницы и рестарт API", async () => {
    const cookie = await loginCookie();

    const first = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().user.isDeveloper, true);

    const restarted = await buildServer({
      prisma,
      env,
      logger: silentLogger,
      sessions: new SessionService(prisma, 720),
      oauth: {} as AppContext["oauth"],
      sync: {} as AppContext["sync"],
      cases: {} as AppContext["cases"],
      approvals: {} as AppContext["approvals"],
      messenger: {} as AppContext["messenger"],
      delivery: {} as AppContext["delivery"],
      recovery: {} as AppContext["recovery"],
      discord: discordStub,
      journal: { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as AppContext["journal"],
    });

    const afterRestart = await restarted.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie },
    });
    assert.equal(afterRestart.statusCode, 200, "сессия хранится в БД, а не в памяти процесса");
    await restarted.close();
  });

  it("сессия продлевается, когда истекла половина срока", async () => {
    const cookie = await loginCookie();
    const token = cookie.split("=")[1] ?? "";

    const soon = new Date(Date.now() + 24 * 3_600_000);
    await prisma.session.update({
      where: { tokenHash: sha256(decodeURIComponent(token)) },
      data: { expiresAt: soon },
    });

    const res = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    assert.equal(res.statusCode, 200);
    assert.ok(res.headers["set-cookie"], "cookie переустанавливается с новым сроком");

    const stored = await prisma.session.findUniqueOrThrow({
      where: { tokenHash: sha256(decodeURIComponent(token)) },
    });
    assert.ok(
      stored.expiresAt.getTime() > soon.getTime() + 20 * 24 * 3_600_000,
      "срок в БД сдвинулся вперёд",
    );
  });

  it("истёкшая сессия не пускает и удаляется", async () => {
    const token = randomBytes(32).toString("base64url");
    await prisma.session.create({
      data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() - 1_000) },
    });

    const res = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    });

    assert.equal(res.statusCode, 401);
    const left = await prisma.session.findUnique({ where: { tokenHash: sha256(token) } });
    assert.equal(left, null, "истёкшая сессия подчищается");
  });

  it("logout инвалидирует сессию в базе, а не только в браузере", async () => {
    const cookie = await loginCookie();

    const out = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie, origin: "http://localhost:5173" },
    });
    assert.equal(out.statusCode, 200);

    const after = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    assert.equal(after.statusCode, 401);
  });

  it("выход со всех устройств закрывает остальные сессии", async () => {
    const first = await loginCookie();
    const second = await loginCookie();

    await app.inject({
      method: "POST",
      url: "/api/auth/logout-all",
      headers: { cookie: first, origin: "http://localhost:5173" },
    });

    const other = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: second } });
    assert.equal(other.statusCode, 401, "вторая сессия тоже закрыта");
  });

  it("изменяющий запрос с чужого origin отклоняется (CSRF)", async () => {
    const cookie = await loginCookie();

    const res = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie, origin: "https://evil.example.com" },
    });

    assert.equal(res.statusCode, 403);
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    assert.equal(me.statusCode, 200);
  });

  it("токен сессии не хранится в базе в открытом виде", async () => {
    const token = (await loginCookie()).split("=")[1] ?? "";

    const plain = await prisma.session.findFirst({ where: { tokenHash: token } });
    assert.equal(plain, null, "в БД лежит только хеш");

    const hashed = await prisma.session.findUnique({ where: { tokenHash: sha256(token) } });
    assert.ok(hashed);
  });

  const sessionFor = async (discordUserId: string, username: string) => {
    const user = await prisma.user.upsert({ where: { discordUserId }, update: {}, create: { discordUserId, username } });
    return { user, cookie: await loginCookie(user.id) };
  };

  it("лидер со снятым доступом удаляется из доступов; сессия жива, панель закрыта", async () => {
    const { user, cookie } = await sessionFor("444000111222333001", "leader-revoked");
    await prisma.permission.create({ data: { serverId, userId: user.id, role: "LEADER", scopes: [] } });

    const before = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    assert.equal(before.json().access.panel, true);

    const revoked = await app.inject({
      method: "DELETE",
      url: `/api/servers/${serverId}/permissions/${user.id}`,
      headers: { cookie: (await sessionFor("555000111222333444", "dev")).cookie },
    });
    assert.equal(revoked.statusCode, 200);
    const row = await prisma.permission.findUnique({ where: { serverId_userId: { serverId, userId: user.id } } });
    assert.equal(row, null, "пользователь удалён из списка доступов");

    const after = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    assert.equal(after.statusCode, 200);
    assert.deepEqual(after.json().servers, []);
    assert.equal(after.json().access.panel, false);
    assert.equal(after.json().access.site, false, "роль лидера снята вместе с доступом, в составе он не состоит");

    const cases = await app.inject({ method: "GET", url: `/api/servers/${serverId}/cases`, headers: { cookie } });
    assert.equal(cases.statusCode, 403);

    const devCookie = (await sessionFor("555000111222333444", "dev")).cookie;
    const granted = await app.inject({
      method: "PUT",
      url: `/api/servers/${serverId}/permissions`,
      headers: { cookie: devCookie, "content-type": "application/json" },
      payload: { discordUserId: "444000111222333001", role: "LEADER", scopes: [] },
    });
    assert.equal(granted.statusCode, 200);
    const again = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    assert.equal(again.json().access.panel, true);
  });

  it("заместитель получает только отмеченные лидером права", async () => {
    const leader = await sessionFor("444000111222333010", "leader-boxes");
    await prisma.permission.deleteMany({ where: { serverId, role: "LEADER" } });
    await prisma.permission.create({ data: { serverId, userId: leader.user.id, role: "LEADER", scopes: [] } });
    const deputy = await sessionFor("444000111222333011", "deputy-economy");
    const json = { "content-type": "application/json" };

    const granted = await app.inject({
      method: "PUT",
      url: `/api/servers/${serverId}/permissions`,
      headers: { cookie: leader.cookie, ...json },
      payload: { discordUserId: "444000111222333011", role: "DEPUTY_LEADER", permissions: ["economy"] },
    });
    assert.equal(granted.statusCode, 200, granted.body);

    const me = (await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: deputy.cookie } })).json();
    const mine = me.servers.find((s: { id: string }) => s.id === serverId);
    assert.deepEqual(mine.permissions, ["economy"]);
    assert.ok(mine.scopes.includes("economy.manage"));
    assert.equal(mine.scopes.includes("settings.manage"), false);

    const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie: deputy.cookie } });
    assert.equal((await get(`/api/servers/${serverId}/economy/operations`)).statusCode, 200, "экономика отмечена");
    assert.equal((await get(`/api/servers/${serverId}/cases`)).statusCode, 200, "обращения видны всегда");
    assert.equal((await get(`/api/servers/${serverId}`)).statusCode, 403, "настройки — только с «Рабочим пространством»");
    assert.equal((await get(`/api/servers/${serverId}/docflow`)).statusCode, 403, "документооборот не отмечен");
    assert.equal((await get(`/api/servers/${serverId}/audit`)).statusCode, 403, "аудит не отмечен");
    assert.equal((await get(`/api/servers/${serverId}/permissions`)).statusCode, 403, "список доступов — с «Управлением»");

    const changed = await app.inject({
      method: "PATCH",
      url: `/api/servers/${serverId}/permissions/${deputy.user.id}`,
      headers: { cookie: leader.cookie, ...json },
      payload: { permissions: ["workspace", "management"] },
    });
    assert.equal(changed.statusCode, 200, changed.body);
    assert.equal((await get(`/api/servers/${serverId}`)).statusCode, 200);
    assert.equal((await get(`/api/servers/${serverId}/economy/operations`)).statusCode, 403, "экономику сняли");
    const logged = await prisma.auditLog.findFirst({ where: { serverId, action: "PERMISSION_UPDATED", entityId: deputy.user.id } });
    assert.ok(logged, "изменение прав в журнале");

    const tooMuch = await app.inject({
      method: "PUT",
      url: `/api/servers/${serverId}/permissions`,
      headers: { cookie: deputy.cookie, ...json },
      payload: { discordUserId: "444000111222333012", role: "DEPUTY_LEADER", permissions: ["economy"] },
    });
    assert.equal(tooMuch.statusCode, 403, "экономики у него самого нет");
    const fine = await app.inject({
      method: "PUT",
      url: `/api/servers/${serverId}/permissions`,
      headers: { cookie: deputy.cookie, ...json },
      payload: { discordUserId: "444000111222333012", role: "DEPUTY_LEADER", permissions: ["workspace"] },
    });
    assert.equal(fine.statusCode, 200, fine.body);
    const leaderGrant = await app.inject({
      method: "PUT",
      url: `/api/servers/${serverId}/permissions`,
      headers: { cookie: deputy.cookie, ...json },
      payload: { discordUserId: "444000111222333013", role: "LEADER" },
    });
    assert.equal(leaderGrant.statusCode, 403, "лидера заместитель не назначает");

    const list = await get(`/api/servers/${serverId}/permissions`);
    assert.equal(list.statusCode, 200);
    const rows = list.json() as { userId: string; manageable: boolean }[];
    assert.equal(rows.find((r) => r.userId === leader.user.id)?.manageable, false);
    assert.equal(rows.find((r) => r.userId === deputy.user.id)?.manageable, false);
    const revokeLeader = await app.inject({ method: "DELETE", url: `/api/servers/${serverId}/permissions/${leader.user.id}`, headers: { cookie: deputy.cookie } });
    assert.equal(revokeLeader.statusCode, 403);
    const selfEdit = await app.inject({
      method: "PATCH",
      url: `/api/servers/${serverId}/permissions/${deputy.user.id}`,
      headers: { cookie: deputy.cookie, ...json },
      payload: { permissions: ["workspace", "management"] },
    });
    assert.equal(selfEdit.statusCode, 403, "свои права не меняет");
  });

  it("вошёл, но доступа нет ни к панели, ни к сайту — сценарий C, без разлогина", async () => {
    const { cookie } = await sessionFor("444000111222333002", "nobody");
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    assert.equal(me.statusCode, 200);
    assert.deepEqual(me.json().access, { panel: false, site: false, siteUrl: null });
  });

  it("разработчику доступно всё", async () => {
    const { cookie } = await sessionFor("555000111222333444", "dev");
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    assert.equal(me.json().access.panel, true);
    assert.equal(me.json().access.site, true);
  });
});
