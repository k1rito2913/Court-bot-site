import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError, NotFoundError } from "@court/shared";
import type { AppContext } from "../context";
import { SCOPES, type Guards } from "../middleware/rbac";
import { idParams, muteRemindersBody, serverParams } from "../schemas";
import { CLEAR_MUTE } from "./cases.routes";
import { audit } from "../audit";

const decisionBody = z.object({ approved: z.boolean() });

// Окончательные решения.
export function registerApprovalRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const view = { preHandler: guards.requireServerAccess(SCOPES.casesView) };
  const decide = { preHandler: guards.requireServerAccess(SCOPES.approvalsDecide) };

  app.get("/api/servers/:serverId/approvals", view, async (request) => {
    serverParams.parse(request.params);

    const rows = await ctx.prisma.statusApproval.findMany({
      where: { serverId: request.serverId!, state: "PENDING" },
      orderBy: { createdAt: "asc" },
      include: {
        case: { select: { id: true, title: true, url: true } },
        status: { select: { id: true, name: true, color: true, stage: true } },
        requestedBy: { select: { username: true, globalName: true, discordUserId: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      case: row.case,
      status: row.status,
      requestedBy: row.requestedBy.globalName ?? row.requestedBy.username,
    }));
  });

  app.post("/api/servers/:serverId/approvals/:id", decide, async (request) => {
    const { id } = idParams.parse(request.params);
    const { approved } = decisionBody.parse(request.body);
    const serverId = request.serverId!;

    const approval = await ctx.prisma.statusApproval.findFirst({
      where: { id, serverId },
      include: {
        status: true,
        case: { select: { id: true, statusId: true, title: true } },
        requestedBy: { select: { username: true, globalName: true } },
      },
    });

    if (!approval) throw new NotFoundError("Заявка на подтверждение", id);
    if (approval.state !== "PENDING") {
      throw new AppError("Заявка уже закрыта", "APPROVAL_SETTLED", 409);
    }

    await ctx.approvals.decide({
      approvalId: id,
      approved,
      deciderUserId: request.currentUser!.userId,
    });

    await audit(ctx, request, {
      serverId,
      action: approved ? "APPROVAL_CONFIRMED" : "APPROVAL_REJECTED",
      entity: "approval",
      entityId: id,
      summary:
        (approved ? "Подтверждён" : "Отклонён") +
        ` статус «${approval.status.name}» по обращению «${approval.case.title}»` +
        ` (запросил ${approval.requestedBy.globalName ?? approval.requestedBy.username})`,
      after: { statusId: approval.statusId },
    });

    return { ok: true, approved };
  });

  // Пауза напоминаний.
  app.post("/api/servers/:serverId/cases/:id/mute-reminders", decide, async (request) => {
    const { id } = idParams.parse(request.params);
    const { minutes } = muteRemindersBody.parse(request.body);
    const serverId = request.serverId!;

    const found = await ctx.prisma.case.findFirst({ where: { id, serverId }, select: { id: true, title: true } });
    if (!found) throw new NotFoundError("Обращение", id);

    const now = new Date();
    const until = new Date(now.getTime() + minutes * 60_000);

    await ctx.prisma.case.update({
      where: { id },
      data: {
        remindersMutedUntil: until,
        remindersMutedAt: now,
        remindersMuteMinutes: minutes,
        remindersMutedById: request.currentUser!.userId,
        staleRemindedAt: null,
      },
    });

    await audit(ctx, request, {
      serverId,
      action: "REMINDERS_MUTED",
      entity: "case",
      entityId: id,
      summary: `Напоминания по обращению «${found.title}» отложены на ${minutes} мин.`,
      after: { mutedUntil: until, minutes },
    });

    return { ok: true, mutedUntil: until, minutes };
  });

  app.delete("/api/servers/:serverId/cases/:id/mute-reminders", decide, async (request) => {
    const { id } = idParams.parse(request.params);

    const found = await ctx.prisma.case.findFirst({ where: { id, serverId: request.serverId! }, select: { title: true } });
    await ctx.prisma.case.updateMany({
      where: { id, serverId: request.serverId! },
      data: CLEAR_MUTE,
    });

    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "REMINDERS_UNMUTED",
      entity: "case",
      entityId: id,
      summary: `Напоминания по обращению${found ? ` «${found.title}»` : ""} возобновлены`,
    });

    return { ok: true };
  });
}
