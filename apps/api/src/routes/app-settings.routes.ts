import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError } from "@court/shared";
import { APP_SETTING, SqlAppSettingsRepository, prismaExecutor } from "@court/db";
import type { AppContext } from "../context";
import { audit } from "../audit";
import type { Guards } from "../middleware/rbac";

const body = z.object({ watermark67: z.boolean() });

// Глобальные настройки панели.
export function registerAppSettingsRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const settings = () => new SqlAppSettingsRepository(prismaExecutor(ctx.prisma));

  app.get("/api/app/settings", async () => {
    const watermark = await settings()
      .get<{ enabled?: boolean }>(APP_SETTING.watermark67)
      .catch(() => null);
    return {
      watermark67: Boolean(watermark?.enabled),
      calendarUrl: ctx.env.CALENDAR_PUBLIC_URL?.replace(/\/+$/, "") ?? null,
      formsUrl: ctx.env.FORMS_PUBLIC_URL?.replace(/\/+$/, "") ?? null,
      cookieDomain: ctx.env.SESSION_COOKIE_DOMAIN ?? null,
    };
  });

  app.put("/api/dev/app/settings", { preHandler: guards.requireDeveloper }, async (request) => {
    const { watermark67 } = body.parse(request.body);

    await settings().set(APP_SETTING.watermark67, { enabled: watermark67 }, request.currentUser!.userId);

    await audit(ctx, request, {
      serverId: null,
      action: "APP_WATERMARK_TOGGLED",
      entity: "app_settings",
      entityId: APP_SETTING.watermark67,
      summary: watermark67 ? "Включён фон «67» для всех пользователей панели" : "Выключен фон «67»",
      after: { watermark67 },
    });

    return { watermark67 };
  });

  const feedBody = z.object({
    enabled: z.boolean(),
    channelId: z
      .string()
      .regex(/^\d{17,20}$/, "ID канала — число из 17–20 цифр")
      .nullable(),
    serverId: z.string().min(1).max(64).nullable().optional(),
  });

  const feedServerId = async (value: { channelId?: string | null; serverId?: string | null } | null): Promise<string | null> => {
    if (value?.serverId) {
      const saved = await ctx.prisma.server.findFirst({ where: { id: value.serverId, deletedAt: null }, select: { id: true } });
      if (saved) return saved.id;
    }
    if (!value?.channelId) return null;
    const guildId = await ctx.discord.channelGuildId(value.channelId);
    if (!guildId) return null;
    const server = await ctx.prisma.server.findFirst({ where: { discordGuildId: guildId, deletedAt: null }, select: { id: true } });
    return server?.id ?? null;
  };

  app.get("/api/dev/document-feed", { preHandler: guards.requireDeveloper }, async () => {
    const value = await settings()
      .get<{ enabled?: boolean; channelId?: string | null; serverId?: string | null }>(APP_SETTING.documentFeed)
      .catch(() => null);
    const serverId = await feedServerId(value).catch(() => null);
    const queue = await ctx.prisma
      .$queryRaw<{ pending: bigint; sent: bigint; failed: bigint; lastError: string | null; lastSentAt: Date | null }[]>`
        SELECT
          COUNT(*) FILTER (WHERE "status" IN ('PENDING', 'SENDING')) AS "pending",
          COUNT(*) FILTER (WHERE "status" = 'SENT' AND "sentAt" > NOW() - INTERVAL '1 day') AS "sent",
          COUNT(*) FILTER (WHERE "status" = 'FAILED' AND "createdAt" > NOW() - INTERVAL '1 day') AS "failed",
          (SELECT "lastError" FROM "site"."RenderFeed" WHERE "lastError" IS NOT NULL ORDER BY "createdAt" DESC LIMIT 1) AS "lastError",
          MAX("sentAt") AS "lastSentAt"
        FROM "site"."RenderFeed"`
      .catch(() => []);
    const q = queue[0];
    return {
      enabled: Boolean(value?.enabled),
      channelId: value?.channelId ?? null,
      serverId,
      queue: {
        pending: Number(q?.pending ?? 0),
        sent24h: Number(q?.sent ?? 0),
        failed24h: Number(q?.failed ?? 0),
        lastError: q?.lastError ?? null,
        lastSentAt: q?.lastSentAt?.toISOString() ?? null,
      },
    };
  });

  app.put("/api/dev/document-feed", { preHandler: guards.requireDeveloper }, async (request) => {
    const input = feedBody.parse(request.body);
    if (input.enabled && !input.channelId) throw new AppError("Выберите канал, чтобы включить отправку", "VALIDATION", 400);
    const next = { enabled: input.enabled, channelId: input.channelId, serverId: input.channelId ? (input.serverId ?? null) : null };
    await settings().set(APP_SETTING.documentFeed, next, request.currentUser!.userId);
    await audit(ctx, request, {
      serverId: null,
      action: "APP_DOCUMENT_FEED_CHANGED",
      entity: "app_settings",
      entityId: APP_SETTING.documentFeed,
      summary: next.enabled
        ? `Включена отправка актов и ордеров в канал Discord ${next.channelId}`
        : "Выключена отправка актов и ордеров в Discord",
      after: next,
    });
    return next;
  });
}
