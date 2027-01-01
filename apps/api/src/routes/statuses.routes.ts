import type { FastifyInstance } from "fastify";
import { AppError, NotFoundError } from "@court/shared";
import type { Prisma } from "@court/db";
import type { AppContext } from "../context";
import { audit } from "../audit";
import { SCOPES, type Guards } from "../middleware/rbac";
import { idParams, statusBody, statusReorderBody, statusUpdateBody } from "../schemas";

type Stage = "NEW" | "IN_PROGRESS" | "DONE";

const STAGE_ORDER: Record<Stage, number> = { NEW: 0, IN_PROGRESS: 1, DONE: 2 };
const STAGE_LABELS: Record<Stage, string> = { NEW: "новые", IN_PROGRESS: "в работе", DONE: "завершённые" };

// Статусы обращений.
export function registerStatusRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const view = { preHandler: guards.requireServerAccess(SCOPES.casesView) };
  const manage = { preHandler: guards.requireServerAccess(SCOPES.statusesManage) };

  app.get("/api/servers/:serverId/statuses", view, async (request) => {
    const rows = await ctx.prisma.caseStatus.findMany({
      where: { serverId: request.serverId!, name: { not: "Закрыто" } },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      sortOrder: r.sortOrder,
      isDefault: r.isDefault,
      isTerminal: r.isTerminal,
      isArchived: r.isArchived,
      requiresApproval: r.requiresApproval,
      statKind: r.statKind,
      stage: r.stage,
    }));
  });

  app.post("/api/servers/:serverId/statuses", manage, async (request, reply) => {
    const body = statusBody.parse(request.body);
    const serverId = request.serverId!;

    assertNameAllowed(body.name);

    const created = await ctx.prisma.$transaction(async (tx) => {
      const last = await tx.caseStatus.aggregate({ where: { serverId }, _max: { sortOrder: true } });
      const row = await tx.caseStatus.create({
        data: { serverId, name: body.name, stage: body.stage, sortOrder: (last._max.sortOrder ?? 0) + 10 },
      });
      await applyStatusRules(tx, serverId);
      return row;
    });

    await audit(ctx, request, {
      serverId,
      action: "STATUS_CREATED",
      entity: "status",
      entityId: created.id,
      summary: `Создан статус «${body.name}» (${STAGE_LABELS[body.stage]})`,
      after: body,
    });

    reply.code(201);
    return created;
  });

  app.patch("/api/servers/:serverId/statuses/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = statusUpdateBody.parse(request.body ?? {});
    const serverId = request.serverId!;

    const existing = await ctx.prisma.caseStatus.findFirst({ where: { id, serverId } });
    if (!existing) throw new NotFoundError("Статус", id);
    if (!body.name || body.name === existing.name) return existing;

    assertNameAllowed(body.name);
    const updated = await ctx.prisma.caseStatus.update({ where: { id }, data: { name: body.name } });

    await audit(ctx, request, {
      serverId,
      action: "STATUS_UPDATED",
      entity: "status",
      entityId: id,
      summary: `Статус «${existing.name}» переименован в «${body.name}»`,
      before: { name: existing.name },
      after: { name: body.name },
    });

    await refreshCasesOfStatus(ctx, serverId, id);
    return updated;
  });

  // Обращения со статусом остаются без статуса.
  app.delete("/api/servers/:serverId/statuses/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const serverId = request.serverId!;

    const existing = await ctx.prisma.caseStatus.findFirst({ where: { id, serverId } });
    if (!existing) throw new NotFoundError("Статус", id);

    const affected = await ctx.prisma.case.findMany({ where: { statusId: id }, select: { id: true } });

    await ctx.prisma.$transaction(async (tx) => {
      await tx.case.updateMany({ where: { statusId: id }, data: { statusId: null } });
      await tx.caseStatus.delete({ where: { id } });
      await applyStatusRules(tx, serverId);
    });

    await audit(ctx, request, {
      serverId,
      action: "STATUS_DELETED",
      entity: "status",
      entityId: id,
      summary:
        `Удалён статус «${existing.name}»` +
        (affected.length ? ` — обращений осталось без статуса: ${affected.length}` : ""),
      before: { ...existing, casesCount: affected.length },
    });

    for (const row of affected) await ctx.sync.publishCaseCard(row.id);
    await ctx.sync.refreshWorkloadBoard(serverId);

    return { ok: true };
  });

  // Порядок и этапы приходят целиком, как статусы стоят на странице.
  app.post("/api/servers/:serverId/statuses/reorder", manage, async (request) => {
    const { items } = statusReorderBody.parse(request.body);
    const serverId = request.serverId!;
    const previous = await ctx.prisma.caseStatus.findMany({
      where: { serverId },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: { id: true, name: true, stage: true },
    });

    await ctx.prisma.$transaction(async (tx) => {
      for (const [index, item] of items.entries()) {
        await tx.caseStatus.updateMany({
          where: { id: item.id, serverId },
          data: { sortOrder: (index + 1) * 10, stage: item.stage },
        });
      }
      await applyStatusRules(tx, serverId);
    });

    const names = new Map(previous.map((s) => [s.id, s.name]));
    const moved = items
      .filter((item) => previous.find((p) => p.id === item.id)?.stage !== item.stage)
      .map((item) => `«${names.get(item.id)}» → ${STAGE_LABELS[item.stage]}`);
    const after = items.map((item) => names.get(item.id)).filter((n): n is string => Boolean(n));
    await audit(ctx, request, {
      serverId,
      action: "STATUSES_REORDERED",
      entity: "status",
      summary: (moved.length ? `Статусы перенесены: ${moved.join(", ")}` : `Изменён порядок статусов: ${after.join(" → ")}`).slice(0, 500),
      before: { order: previous.map((s) => s.name) },
      after: { order: after },
    });

    return { ok: true };
  });
}

// Свойства статуса задаёт этап: самый верхний ставится новым обращениям,
// завершённые закрывают сроки и требуют подтверждения ПВС или ЗПВС.
export async function applyStatusRules(tx: Prisma.TransactionClient, serverId: string): Promise<void> {
  const rows = await tx.caseStatus.findMany({
    where: { serverId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, stage: true, statKind: true, isArchived: true },
  });
  const ordered = [...rows].sort((a, b) => STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage]);
  const defaultId = ordered.find((s) => !s.isArchived)?.id ?? null;

  for (const [index, row] of ordered.entries()) {
    const done = row.stage === "DONE";
    await tx.caseStatus.update({
      where: { id: row.id },
      data: {
        sortOrder: (index + 1) * 10,
        isDefault: row.id === defaultId,
        isTerminal: done,
        requiresApproval: done,
        statKind:
          row.stage === "NEW"
            ? "NEUTRAL"
            : row.stage === "IN_PROGRESS"
              ? "ACCEPTED"
              : row.statKind === "REJECTED"
                ? "REJECTED"
                : "RESOLVED",
      },
    });
  }
}

// «Закрыто» скрыто из списка статусов, поэтому так назвать нельзя.
function assertNameAllowed(name: string): void {
  if (name.trim().toLowerCase() === "закрыто") {
    throw new AppError('Статус «Закрыто» больше не используется', "STATUS_FORBIDDEN", 400);
  }
}

async function refreshCasesOfStatus(
  ctx: AppContext,
  serverId: string,
  statusId: string,
): Promise<void> {
  const cases = await ctx.prisma.case.findMany({
    where: { serverId, statusId, embedMessageId: { not: null } },
    select: { id: true },
  });

  for (const row of cases) await ctx.sync.publishCaseCard(row.id);
  await ctx.sync.refreshWorkloadBoard(serverId);
}
