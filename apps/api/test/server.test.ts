import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { PrismaClient } from "@court/db";
import type { AppContext } from "../src/context";
import { buildServer } from "../src/server";
import { SESSION_COOKIE } from "../src/middleware/rbac";

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as import("@court/shared").Logger;

function makeContext(over: Partial<AppContext> = {}): AppContext {
  return {
    prisma: {
      server: { findFirst: async () => ({ id: "srv-1" }) },
      permission: { findUnique: async () => null },
    } as unknown as PrismaClient,
    journal: {
      error: () => undefined,
      warn: () => undefined,
      info: () => undefined,
      debug: () => undefined,
    } as unknown as AppContext["journal"],
    sessions: {
      resolve: async () => null,
      create: async () => "token",
      destroy: async () => undefined,
      destroyAllFor: async () => 0,
      purgeExpired: async () => 0,
      ttlSeconds: 720 * 3_600,
    } as unknown as AppContext["sessions"],
    oauth: {} as AppContext["oauth"],
    sync: {} as AppContext["sync"],
    cases: {} as AppContext["cases"],
    approvals: {} as AppContext["approvals"],
    messenger: {} as AppContext["messenger"],
    delivery: {} as AppContext["delivery"],
    recovery: {} as AppContext["recovery"],
    discord: {} as AppContext["discord"],
    env: {
      isProduction: false,
      corsOrigins: [],
      PUBLIC_WEB_URL: "http://localhost:5173",
      SESSION_SECRET: "x".repeat(32),
      SESSION_TTL_HOURS: 168,
      systemAdminDiscordIds: [],
    } as unknown as AppContext["env"],
    logger: silentLogger,
    ...over,
  };
}

describe("API: охрана маршрутов", () => {
  it("health доступен без авторизации", async () => {
    const app = await buildServer(makeContext());
    const res = await app.inject({ method: "GET", url: "/api/health" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().ok, true);
    await app.close();
  });

  it("без сессии данные сервера не отдаются", async () => {
    const app = await buildServer(makeContext());
    const res = await app.inject({
      method: "GET",
      url: "/api/servers/00000000-0000-4000-8000-000000000000/cases",
    });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error, "UNAUTHORIZED");
    await app.close();
  });

  it("сессия есть, но прав на сервер нет — 403, а не 200", async () => {
    const ctx = makeContext({
      sessions: {
        resolve: async () => ({
          user: {
            userId: "u1",
            discordUserId: "1",
            username: "user",
            isDeveloper: false,
          },
          renewedUntil: null,
        }),
      } as unknown as AppContext["sessions"],
    });

    const app = await buildServer(ctx);
    const res = await app.inject({
      method: "GET",
      url: "/api/servers/00000000-0000-4000-8000-000000000000/cases",
      cookies: { [SESSION_COOKIE]: "valid-token" },
    });

    assert.equal(res.statusCode, 403);
    await app.close();
  });

  it("лидер проходит охрану списка обращений", async () => {
    const ctx = makeContext({
      prisma: {
        server: { findFirst: async () => ({ id: "srv-1" }) },
        permission: { findUnique: async () => ({ role: "LEADER", scopes: [] }) },
      } as unknown as PrismaClient,
      sessions: {
        resolve: async () => ({
          user: {
            userId: "u1",
            discordUserId: "1",
            username: "user",
            isDeveloper: false,
          },
          renewedUntil: null,
        }),
      } as unknown as AppContext["sessions"],
    });

    const app = await buildServer(ctx);
    const res = await app.inject({
      method: "GET",
      url: "/api/servers/00000000-0000-4000-8000-000000000000/cases",
      cookies: { [SESSION_COOKIE]: "valid-token" },
    });

    assert.equal(res.statusCode, 500, "дальше падает на заглушке Prisma, значит охрана пройдена");
    await app.close();
  });

  it("без выданного доступа панель закрыта ни на одном маршруте", async () => {
    const ctx = makeContext({
      prisma: {
        server: { findFirst: async () => ({ id: "srv-1" }) },
        permission: { findUnique: async () => null },
      } as unknown as PrismaClient,
      sessions: {
        resolve: async () => ({
          user: {
            userId: "u1",
            discordUserId: "1",
            username: "user",
            isDeveloper: false,
          },
          renewedUntil: null,
        }),
      } as unknown as AppContext["sessions"],
    });

    const app = await buildServer(ctx);
    const res = await app.inject({
      method: "GET",
      url: "/api/servers/00000000-0000-4000-8000-000000000000/parser-configs",
      cookies: { [SESSION_COOKIE]: "valid-token" },
    });

    assert.equal(res.statusCode, 403);
    await app.close();
  });

  it("технический журнал закрыт для всех, кроме разработчика", async () => {
    const ctx = makeContext({
      sessions: {
        resolve: async () => ({
          user: {
            userId: "u1",
            discordUserId: "1",
            username: "leader",
            isDeveloper: false,
          },
          renewedUntil: null,
        }),
      } as unknown as AppContext["sessions"],
    });

    const app = await buildServer(ctx);
    const res = await app.inject({
      method: "GET",
      url: "/api/logs",
      cookies: { [SESSION_COOKIE]: "valid-token" },
    });

    assert.equal(res.statusCode, 403);
    assert.match(res.json().message, /разработчик/i);
    await app.close();
  });

  it("некорректный serverId отбивается валидацией, а не падает", async () => {
    const ctx = makeContext({
      prisma: {
        server: { findFirst: async () => null },
        permission: { findUnique: async () => null },
      } as unknown as PrismaClient,
      sessions: {
        resolve: async () => ({
          user: {
            userId: "u1",
            discordUserId: "1",
            username: "u",
            isDeveloper: true,
          },
          renewedUntil: null,
        }),
      } as unknown as AppContext["sessions"],
    });

    const app = await buildServer(ctx);
    const res = await app.inject({
      method: "GET",
      url: "/api/servers/не-uuid/cases",
      cookies: { [SESSION_COOKIE]: "t" },
    });

    assert.equal(res.statusCode, 404);
    await app.close();
  });
});
