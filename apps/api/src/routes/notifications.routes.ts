import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { notifyOutbox } from "@court/db";
import type { AppContext } from "../context";
import { SCOPES, type Guards } from "../middleware/rbac";

const querySchema = z.object({
  status: z.enum(["PENDING", "PROCESSING", "SENT", "FAILED", "SKIPPED", "AWAITING_CHANNEL"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
});

// Доставка уведомлений.
export function registerNotificationRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: Guards,
): void {
  app.get(
    "/api/servers/:serverId/notifications",
    { preHandler: guards.requireServerAccess(SCOPES.settingsManage) },
    async (request) => {
      const q = querySchema.parse(request.query);
      const where = { serverId: request.serverId!, ...(q.status ? { status: q.status } : {}) };

      const [total, items] = await Promise.all([
        ctx.prisma.notification.count({ where }),
        ctx.prisma.notification.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (q.page - 1) * q.perPage,
          take: q.perPage,
          select: {
            id: true,
            eventType: true,
            channelId: true,
            status: true,
            attempts: true,
            lastError: true,
            discordMessageId: true,
            scheduledFor: true,
            processingAt: true,
            sentAt: true,
            failedAt: true,
            correlationId: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
      ]);

      return { total, page: q.page, perPage: q.perPage, items };
    },
  );

  app.post(
    "/api/servers/:serverId/notifications/:id/retry",
    { preHandler: guards.requireServerAccess(SCOPES.settingsManage) },
    async (request, reply) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);

      const result = await ctx.prisma.notification.updateMany({
        where: { id, serverId: request.serverId!, status: { in: ["FAILED", "SKIPPED"] } },
        data: {
          status: "PENDING",
          scheduledFor: new Date(),
          processingAt: null,
          failedAt: null,
          lastError: null,
          attempts: 0,
        },
      });

      if (!result.count) {
        return reply.code(404).send({
          error: "NOT_FOUND",
          message: "Уведомление не найдено или уже отправлено",
        });
      }

      notifyOutbox(ctx.prisma, ctx.logger);

      ctx.logger.info(
        { actorUserId: request.currentUser?.userId, serverId: request.serverId, notificationId: id },
        "Уведомление возвращено в очередь вручную",
      );

      return { ok: true };
    },
  );
}
