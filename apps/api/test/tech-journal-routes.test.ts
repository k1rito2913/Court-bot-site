import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { disconnectPrisma, getPrisma } from "@court/db";
import { SessionService } from "../src/auth/session";
import { SESSION_COOKIE } from "../src/auth/cookies";
import type { AppContext } from "../src/context";
import { buildServer } from "../src/server";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as import("@court/shared").Logger;
const discordId = () => `7${Array.from(randomBytes(17), (b) => b % 10).join("")}`;

type Item = { id: string; source: string; kind: string; status: string; code: string; message: string | null; user: { username: string } | null };
type Page = { total: number; capped: boolean; items: Item[] };

describe("Технический журнал разработчика", { skip: DATABASE_URL ? false : "нужна TEST_DATABASE_URL (PostgreSQL)" }, () => {
  let prisma: ReturnType<typeof getPrisma>;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let developer = "";
  let outsider = "";
  let actorId = "";
  const serverId = randomUUID();
  const ids = { developer: discordId(), outsider: discordId(), actor: discordId() };
  const actorName = `journal-${randomBytes(4).toString("hex")}`;
  const rows = { created: randomUUID(), refused: randomUUID(), crashed: randomUUID(), system: randomUUID(), bot: randomUUID() };
  const journaled: { level: string; message: string; context: Record<string, unknown> }[] = [];

  const get = (url: string, cookie: string | null = developer) => app.inject({ method: "GET", url, ...(cookie ? { headers: { cookie } } : {}) });
  const list = async (query: string) => (await get(`/api/dev/journal?user=${actorName}&${query}`)).json() as Page;

  before(async () => {
    prisma = getPrisma(DATABASE_URL!);
    await prisma.server.create({ data: { id: serverId, discordGuildId: discordId(), name: "Журнал", isActive: true } });
    const sessions = new SessionService(prisma, 720);
    const login = async (discordUserId: string, username: string) => {
      const user = await prisma.user.create({ data: { discordUserId, username } });
      return { id: user.id, cookie: `${SESSION_COOKIE}=${await sessions.create(user.id, {})}` };
    };
    developer = (await login(ids.developer, "dev-journal")).cookie;
    outsider = (await login(ids.outsider, "outsider-journal")).cookie;
    actorId = (await login(ids.actor, actorName)).id;

    const at = (minutes: number) => new Date(Date.UTC(2026, 10, 18, 12, minutes));
    await prisma.auditLog.createMany({
      data: [
        { id: rows.created, serverId, actorId, action: "TEMPLATE_CREATED", entity: "template", entityId: "tpl-1", summary: "Создан шаблон «Акт»", origin: "panel", createdAt: at(1), after: { webhookUrl: "https://discord.com/api/webhooks/1/secret", name: "Акт" } },
        { id: rows.refused, serverId, actorId, action: "POST /api/servers/:serverId/forms", entity: "forms", summary: "POST /api/servers/x/forms — отказ 403", origin: "panel", createdAt: at(2) },
        { id: rows.crashed, serverId, actorId, action: "PATCH /api/servers/:serverId/cases", entity: "cases", summary: "PATCH /api/servers/x/cases — отказ 500", origin: "panel", createdAt: at(3) },
        { id: rows.bot, serverId, actorId, action: "BOT_INTERACTION", entity: "discord_interaction", summary: "Команда /help", origin: "bot", createdAt: at(4) },
      ],
    });
    await prisma.systemLog.create({
      data: { id: rows.system, level: "error", source: "api", message: "Необработанная ошибка", context: { userId: actorId, serverId, action: "GET /api/servers/:serverId/cases", accessToken: "tok" }, createdAt: at(5) },
    });

    app = await buildServer({
      prisma,
      env: {
        isProduction: false,
        corsOrigins: [],
        PUBLIC_WEB_URL: "https://panel.example",
        SESSION_SECRET: "x".repeat(32),
        SESSION_TTL_HOURS: 720,
        systemAdminDiscordIds: [ids.developer],
        DISCORD_CLIENT_ID: "app",
        sessionCookie: { secure: false, sameSite: "lax" as const },
      } as unknown as AppContext["env"],
      logger: silent,
      sessions,
      delivery: {} as AppContext["delivery"],
      oauth: {} as AppContext["oauth"],
      sync: {} as AppContext["sync"],
      cases: {} as AppContext["cases"],
      approvals: {} as AppContext["approvals"],
      messenger: {} as AppContext["messenger"],
      recovery: {} as AppContext["recovery"],
      discord: {} as AppContext["discord"],
      journal: {
        info: (message: string, context: Record<string, unknown>) => journaled.push({ level: "info", message, context }),
        warn: (message: string, context: Record<string, unknown>) => journaled.push({ level: "warn", message, context }),
        error: (message: string, context: Record<string, unknown>) => journaled.push({ level: "error", message, context }),
      } as unknown as AppContext["journal"],
    });
  });

  after(async () => {
    await app?.close();
    await prisma.systemLog.deleteMany({ where: { id: rows.system } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { serverId } }).catch(() => undefined);
    await prisma.server.deleteMany({ where: { id: serverId } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { discordUserId: { in: Object.values(ids) } } }).catch(() => undefined);
    await disconnectPrisma();
  });

  it("журнал закрыт для всех, кроме разработчика", async () => {
    assert.equal((await get("/api/dev/journal", null)).statusCode, 401);
    assert.equal((await get("/api/dev/journal", outsider)).statusCode, 403);
    assert.equal((await get(`/api/dev/journal/audit/${rows.created}`, outsider)).statusCode, 403);
  });

  it("показывает настоящие ID из обеих таблиц, новые записи сверху", async () => {
    const page = await list("");
    assert.deepEqual(page.items.map((item) => item.id), [rows.system, rows.bot, rows.crashed, rows.refused, rows.created]);
    assert.deepEqual(page.items.map((item) => item.source), ["system", "audit", "audit", "audit", "audit"]);
    assert.equal(page.items[0]!.user?.username, actorName);
  });

  it("определяет тип и статус записи", async () => {
    const byId = new Map((await list("")).items.map((item) => [item.id, item]));
    assert.deepEqual([byId.get(rows.created)!.kind, byId.get(rows.created)!.status], ["create", "success"]);
    assert.deepEqual([byId.get(rows.refused)!.kind, byId.get(rows.refused)!.status], ["request", "warning"]);
    assert.deepEqual([byId.get(rows.crashed)!.kind, byId.get(rows.crashed)!.status], ["request", "error"]);
    assert.deepEqual([byId.get(rows.bot)!.kind, byId.get(rows.bot)!.status], ["bot", "success"]);
    assert.deepEqual([byId.get(rows.system)!.kind, byId.get(rows.system)!.status], ["request", "error"]);
  });

  it("ищет по ID, в том числе по началу и по связанному объекту", async () => {
    assert.deepEqual((await list(`id=${rows.created}`)).items.map((item) => item.id), [rows.created]);
    assert.ok((await list(`id=${rows.created.slice(0, 13)}`)).items.some((item) => item.id === rows.created));
    assert.deepEqual((await list("id=tpl-1")).items.map((item) => item.id), [rows.created]);
  });

  it("фильтрует по типу и статусу, сортирует по времени", async () => {
    assert.deepEqual((await list("status=error")).items.map((item) => item.id), [rows.system, rows.crashed]);
    assert.deepEqual((await list("kind=bot")).items.map((item) => item.id), [rows.bot]);
    assert.equal((await list("order=asc")).items[0]!.id, rows.created);
  });

  it("неизвестный пользователь даёт пустой список", async () => {
    const page = (await get("/api/dev/journal?user=нет-такого-пользователя")).json() as Page;
    assert.deepEqual(page.items, []);
  });

  it("подробности называют таблицу и скрывают секреты", async () => {
    const audit = (await get(`/api/dev/journal/audit/${rows.created}`)).json() as { table: string; entityId: string; technical: { after: Record<string, unknown> } };
    assert.equal(audit.table, "admin.audit_logs");
    assert.equal(audit.entityId, "tpl-1");
    assert.equal(audit.technical.after.webhookUrl, "[скрыто]");
    assert.equal(audit.technical.after.name, "Акт");

    const system = (await get(`/api/dev/journal/system/${rows.system}`)).json() as { table: string; serverName: string; technical: Record<string, unknown> };
    assert.equal(system.table, "admin.system_logs");
    assert.equal(system.serverName, "Журнал");
    assert.equal(system.technical.accessToken, "[скрыто]");
  });

  it("обычный аудит не показывает технические записи", async () => {
    const page = (await get(`/api/servers/${serverId}/audit`)).json() as { items: { id: string }[] };
    assert.deepEqual(page.items.map((item) => item.id), [rows.created]);
  });

  it("новые события видны только в журнале разработчика", async () => {
    const submissionId = randomUUID();
    const added = [
      { id: randomUUID(), action: "SITE_DOCUMENT_UPDATED", entity: "document", kind: "update" },
      { id: randomUUID(), action: "ECONOMY_CLAIM_REVERSED", entity: "case", kind: "update" },
      { id: randomUUID(), action: "submission.create", entity: "submission", entityId: submissionId, kind: "create" },
      { id: randomUUID(), action: "SITE_WARRANT_EXPIRED", entity: "warrant", kind: "update" },
      { id: randomUUID(), action: "PARSER_CASES_IMPORTED", entity: "parser", kind: "create" },
      { id: randomUUID(), action: "FORM_FIELDS_UPDATED", entity: "form", kind: "update" },
    ];
    await prisma.auditLog.createMany({ data: added.map(({ kind: _kind, ...row }) => ({ ...row, serverId, summary: row.action, origin: "worker" })) });

    for (const row of added) {
      const page = (await get(`/api/dev/journal?id=${row.id}`)).json() as Page;
      assert.deepEqual(page.items.map((item) => [item.id, item.kind, item.status]), [[row.id, row.kind, "success"]], row.action);
      assert.equal((await get(`/api/servers/${serverId}/audit/${row.id}`)).statusCode, 404, row.action);
    }

    const panel = (await get(`/api/servers/${serverId}/audit?perPage=200`)).json() as { items: { id: string }[] };
    assert.ok(!panel.items.some((item) => added.some((row) => row.id === item.id)));
    const actions = (await get(`/api/servers/${serverId}/audit/actions`)).json() as string[];
    assert.ok(!added.some((row) => actions.includes(row.action)));
    const history = (await get(`/api/servers/${serverId}/submissions/parole/${submissionId}/history`)).json() as { items: unknown[] };
    assert.deepEqual(history.items, [], "история правок заявки не показывает новую запись");

    await prisma.auditLog.deleteMany({ where: { id: { in: added.map((row) => row.id) } } });
  });

  it("запись о доступе отдаёт профиль затронутого пользователя", async () => {
    const id = randomUUID();
    await prisma.auditLog.create({ data: { id, serverId, action: "PERMISSION_GRANTED", entity: "permission", entityId: actorId, summary: "Выдан доступ", origin: "panel" } });
    const page = (await get(`/api/servers/${serverId}/audit?action=PERMISSION_GRANTED`)).json() as { items: { id: string; subject: { username: string; discordUserId: string } | null }[] };
    const item = page.items.find((row) => row.id === id);
    assert.equal(item?.subject?.username, actorName);
    assert.equal(item?.subject?.discordUserId, ids.actor);
    await prisma.auditLog.delete({ where: { id } });
  });

  it("чтение журнала не создаёт новых записей аудита", async () => {
    const before = await prisma.auditLog.count({ where: { serverId } });
    await get("/api/dev/journal");
    assert.equal(await prisma.auditLog.count({ where: { serverId } }), before);
  });

  it("выход записывается в системный журнал с пользователем", async () => {
    const sessions = new SessionService(prisma, 720);
    const cookie = `${SESSION_COOKIE}=${await sessions.create(actorId, {})}`;
    const response = await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie } });
    assert.equal(response.statusCode, 200);
    const event = journaled.find((entry) => entry.message === "Выход из панели");
    assert.equal(event?.context.userId, actorId);
    assert.equal(event?.context.kind, "auth");
  });
});
