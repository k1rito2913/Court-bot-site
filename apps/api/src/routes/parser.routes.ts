import type { FastifyInstance } from "fastify";
import { AppError, NotFoundError } from "@court/shared";
import { assertPublicHttpUrl, createAdapter } from "@court/parser";
import type { AppContext } from "../context";
import { audit, describeChanges } from "../audit";
import { SCOPES, type Guards } from "../middleware/rbac";
import { idParams, parserConfigBody } from "../schemas";

const PARSER_FIELDS: Record<string, string> = {
  name: "название",
  adapter: "движок",
  baseUrl: "адрес форума",
  sectionUrl: "раздел",
  intervalSeconds: "интервал",
  isEnabled: "включён",
  selectors: "селекторы",
  maxPages: "страниц раздела",
  threadMaxPages: "страниц темы",
  includeSticky: "закреплённые темы",
  addToCases: "добавлять в рабочее пространство",
  instance: "вкладка «Обращений»",
  requestTimeoutMs: "таймаут запроса",
  userAgent: "User-Agent",
  displayName: "название в уведомлениях",
  notifyEnabled: "сообщать в Discord-канал",
  notifyChannelId: "канал уведомлений",
  notifyWebhookUrl: "вебхук канала",
  notifyText: "текст сообщения",
  forumChannelId: "Discord-форум для публикаций",
  forumWebhookUrl: "вебхук форума",
  forumText: "текст публикации",
  forumMentions: "упоминания в форуме",
  notifyMentions: "упоминания",
};

// Ссылка вебхука — секрет, в журнал пишем только факт.
const SECRET_FIELDS = ["notifyWebhookUrl", "forumWebhookUrl"];
const maskSecret = (value: unknown) => (value ? "задан" : "—");

function maskSecrets<T extends Record<string, unknown>>(data: T): T {
  const out: Record<string, unknown> = { ...data };
  for (const key of SECRET_FIELDS) if (key in out) out[key] = maskSecret(out[key]);
  return out as T;
}

const PARSER_FORMAT: Record<string, (value: unknown) => string> = {
  notifyWebhookUrl: maskSecret,
  forumWebhookUrl: maskSecret,
  intervalSeconds: (v) => (typeof v === "number" ? `${v} с` : "—"),
  requestTimeoutMs: (v) => (typeof v === "number" ? `${v} мс` : "—"),
  selectors: (v) => (v && typeof v === "object" && Object.keys(v).length ? JSON.stringify(v) : "—"),
};

function parserCopy(config: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const key of ["id", ...Object.keys(PARSER_FIELDS)]) if (key in config) out[key] = config[key];
  return maskSecrets(out);
}

export function registerParserRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const manage = { preHandler: guards.requireServerAccess(SCOPES.parserManage) };

  app.get("/api/servers/:serverId/parser-configs", manage, async (request) => {
    return ctx.prisma.parserConfig.findMany({
      where: { serverId: request.serverId! },
      orderBy: { name: "asc" },
      include: { _count: { select: { cases: true } } },
    });
  });

  app.post("/api/servers/:serverId/parser-configs", manage, async (request, reply) => {
    const body = parserConfigBody.parse(request.body);
    const serverId = request.serverId!;
    const baseUrl = body.baseUrl ?? new URL(body.sectionUrl).origin;
    await assertPublicHttpUrl(baseUrl);
    await assertPublicHttpUrl(body.sectionUrl);

    const taken = await ctx.prisma.parserConfig.findFirst({ where: { serverId, sectionUrl: body.sectionUrl }, select: { id: true } });
    if (taken) throw new AppError("Этот раздел уже отслеживается", "PARSER_SECTION_EXISTS", 409);

    const name = await uniqueName(ctx, serverId, body.name ?? (await sectionTitle(ctx, body.adapter, baseUrl, body.sectionUrl)));

    const created = await ctx.prisma.parserConfig.create({
      data: {
        serverId,
        ...body,
        name,
        baseUrl,
        selectors: body.selectors ?? {},
        userAgent: body.userAgent ?? null,
      },
    });

    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "PARSER_ADDED",
      entity: "parser",
      entityId: created.id,
      summary: `Добавлен парсер «${created.name}»: ${created.sectionUrl}${created.isEnabled ? " (сразу включён)" : ""}`,
      after: parserCopy(created as unknown as Record<string, unknown>),
    });

    reply.code(201);
    return created;
  });

  app.patch("/api/servers/:serverId/parser-configs/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const raw = (request.body ?? {}) as Record<string, unknown>;
    const parsed = parserConfigBody.partial().parse(raw);
    const body = Object.fromEntries(Object.entries(parsed).filter(([key]) => key in raw)) as typeof parsed;

    const before = await assertConfig(ctx, id, request.serverId!);
    if (body.sectionUrl && !body.baseUrl) body.baseUrl = new URL(body.sectionUrl).origin;
    if (body.name) body.name = await uniqueName(ctx, request.serverId!, body.name, id);
    if (body.baseUrl) await assertPublicHttpUrl(body.baseUrl);
    if (body.sectionUrl) await assertPublicHttpUrl(body.sectionUrl);

    const updated = await ctx.prisma.parserConfig.update({
      where: { id },
      data: { ...body, consecutiveFailures: 0, lastError: null },
    });

    const changes = describeChanges(before as unknown as Record<string, unknown>, body as Record<string, unknown>, PARSER_FIELDS, PARSER_FORMAT);
    const onlyToggle = Object.keys(body).length === 1 && body.isEnabled !== undefined;
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: onlyToggle ? (body.isEnabled ? "PARSER_ENABLED" : "PARSER_DISABLED") : "PARSER_UPDATED",
      entity: "parser",
      entityId: id,
      summary: onlyToggle
        ? `Парсер «${before.name}» ${body.isEnabled ? "включён" : "выключен"}`
        : `Парсер «${before.name}»: ${changes || "сохранён без изменений"}`,
      before: maskSecrets(Object.fromEntries(Object.keys(body).map((key) => [key, (before as Record<string, unknown>)[key]]))),
      after: maskSecrets(body as Record<string, unknown>),
    });

    return updated;
  });

  app.delete("/api/servers/:serverId/parser-configs/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const config = await assertConfig(ctx, id, request.serverId!);
    await ctx.prisma.parserConfig.delete({ where: { id } });
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "PARSER_DELETED",
      entity: "parser",
      entityId: id,
      summary: `Удалён парсер «${config.name}»: ${config.sectionUrl}`,
      before: parserCopy(config as unknown as Record<string, unknown>),
    });
    return { ok: true };
  });

  // Проверка подключения.
  app.post("/api/servers/:serverId/parser-configs/:id/test", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const config = await assertConfig(ctx, id, request.serverId!);

    const adapter = createAdapter({
      adapter: config.adapter,
      baseUrl: config.baseUrl,
      selectors: (config.selectors ?? {}) as Record<string, string>,
      maxPages: 1,
      logger: ctx.logger,
      http: {
        timeoutMs: config.requestTimeoutMs,
        maxRetries: 1,
        retryBaseDelayMs: ctx.env.PARSER_RETRY_BASE_DELAY_MS,
        userAgent: config.userAgent ?? ctx.env.PARSER_USER_AGENT,
        minRequestIntervalMs: 0,
        logger: ctx.logger,
      },
    });

    const result = await adapter.testConnection(config.sectionUrl);
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "PARSER_TESTED",
      entity: "parser",
      entityId: id,
      summary: `Проверка парсера «${config.name}»: ${result.ok ? `связь есть, тем найдено ${result.threadsDetected}` : `ошибка — ${result.message}`}`.slice(0, 500),
      after: result,
    });
    return result;
  });

  // Ручной запуск.
  app.post("/api/servers/:serverId/parser-configs/:id/run", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const config = await assertConfig(ctx, id, request.serverId!);

    const run = await ctx.prisma.parserRun.create({
      data: {
        parserConfigId: id,
        status: "QUEUED",
        isManual: true,
        triggeredById: request.currentUser!.userId,
      },
      select: { id: true },
    });

    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "PARSER_RUN_REQUESTED",
      entity: "parser",
      entityId: id,
      summary: `Ручной запуск парсера «${config.name}»`,
      after: { runId: run.id },
    });

    return { ok: true, runId: run.id, queued: true };
  });


}

// Название раздела со страницы форума, а если не вышло — из ссылки.
async function sectionTitle(ctx: AppContext, adapterKey: string, baseUrl: string, sectionUrl: string): Promise<string> {
  try {
    const adapter = createAdapter({
      adapter: adapterKey,
      baseUrl,
      selectors: {},
      maxPages: 1,
      logger: ctx.logger,
      http: {
        timeoutMs: 15_000,
        maxRetries: 1,
        retryBaseDelayMs: ctx.env.PARSER_RETRY_BASE_DELAY_MS,
        userAgent: ctx.env.PARSER_USER_AGENT,
        minRequestIntervalMs: 0,
        logger: ctx.logger,
      },
    });
    const result = await adapter.testConnection(sectionUrl);
    if (result.sectionTitle) return result.sectionTitle.slice(0, 100);
  } catch {
    // Страница недоступна — название возьмём из ссылки.
  }
  const slug = new URL(sectionUrl).pathname.split("/").filter(Boolean).pop() ?? "";
  return slug.replace(/\.\d+$/, "").replace(/[-_]+/g, " ").trim().slice(0, 100) || "Раздел форума";
}

// Названия разделов уникальны: по ним бот находит раздел в командах.
async function uniqueName(ctx: AppContext, serverId: string, wanted: string, exceptId?: string): Promise<string> {
  const rows = await ctx.prisma.parserConfig.findMany({
    where: { serverId, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { name: true },
  });
  const used = new Set(rows.map((r) => r.name.toLowerCase()));
  if (!used.has(wanted.toLowerCase())) return wanted;
  for (let i = 2; ; i++) {
    const candidate = `${wanted} (${i})`.slice(0, 100);
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

async function assertConfig(ctx: AppContext, id: string, serverId: string) {
  const config = await ctx.prisma.parserConfig.findFirst({ where: { id, serverId } });
  if (!config) throw new NotFoundError("Конфигурация парсера", id);
  return config;
}
