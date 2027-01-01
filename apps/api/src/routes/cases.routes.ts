import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { AppError, NotFoundError, stableHash } from "@court/shared";
import {
  assertCaseStatusUnchanged,
  cancelHearing,
  cancelOpenApprovalIn,
  notifyOutbox,
  saveHearing,
  settleCancelledApproval,
  toJson,
  type HearingTx,
  type Prisma,
} from "@court/db";
import type { AppContext } from "../context";
import { audit, describeChanges } from "../audit";
import { caseSnapshot } from "../snapshots";
import { applyClaimAccrual } from "../economy";
import { can, formatHearingMoment, isFinalDecision, parseCourtMoment } from "@court/core";
import { SCOPES, type Guards } from "../middleware/rbac";
import {
  assignBody,
  caseMemberParams,
  casesQuery,
  changeStatusBody,
  bulkCaseUpdateBody,
  createCaseBody,
  hearingBody,
  idParams,
  replaceAssignmentBody,
  updateCaseBody,
} from "../schemas";

// Обращения.
export function registerCaseRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const view = { preHandler: guards.requireServerAccess(SCOPES.casesView) };
  const manage = { preHandler: guards.requireServerAccess(SCOPES.casesManage) };

  // Вкладки «Обращений»: инстанция раздела, а без неё — название раздела.
  app.get("/api/servers/:serverId/case-sections", view, async (request) => {
    const rows = await ctx.prisma.parserConfig.findMany({
      where: { serverId: request.serverId!, addToCases: true },
      orderBy: { createdAt: "asc" },
      select: { name: true, instance: true },
    });
    const tabs = [...new Set(rows.map((row) => row.instance?.trim() || row.name))];
    return tabs.map((name) => ({ id: name, name }));
  });

  app.patch("/api/servers/:serverId/cases/bulk", manage, async (request) => {
    const body = bulkCaseUpdateBody.parse(request.body);
    const serverId = request.serverId!;
    const uniqueCaseIds = [...new Set(body.caseIds)];
    const existing = await ctx.prisma.case.findMany({
      where: { id: { in: uniqueCaseIds }, serverId },
      select: {
        id: true,
        statusId: true,
        isOverdue: true,
        title: true,
        url: true,
        status: { select: { statKind: true } },
      },
    });
    if (existing.length !== uniqueCaseIds.length) {
      throw new AppError("Одно или несколько обращений не найдены на этом сервере", "CASE_NOT_FOUND", 404);
    }

    let targetStatus: Awaited<ReturnType<typeof requireStatus>> | null = null;
    if (body.statusId !== undefined) {
      targetStatus = await requireStatus(ctx, body.statusId, serverId);
      const canDecideSelf = can(
        request.accessGrant ?? { role: request.accessRole!, extraScopes: [] },
        SCOPES.approvalsDecide,
      );
      if (targetStatus.requiresApproval && !canDecideSelf) {
        throw new AppError(
          "Массовая смена на статус, требующий согласования, запрещена. Создайте согласования по обращениям по отдельности.",
          "APPROVAL_REQUIRED",
          409,
        );
      }
    }

    const changed = existing.filter((row) =>
      (body.statusId !== undefined && row.statusId !== body.statusId) ||
      (body.isOverdue !== undefined && row.isOverdue !== body.isOverdue),
    );
    if (changed.length === 0) return { updated: 0 };

    const now = new Date();
    const statusChanged = changed.filter((row) => body.statusId !== undefined && row.statusId !== body.statusId);

    const cancelled = await ctx.prisma.$transaction(async (tx) => {
      const withdrawn = [];
      for (const row of statusChanged) {
        await assertCaseStatusUnchanged(tx, row.id, row.statusId);
        withdrawn.push(await cancelOpenApprovalIn(tx, row.id, request.currentUser!.userId));
      }
      for (const row of changed) {
        const data: Prisma.CaseUncheckedUpdateInput = {};
          if (body.statusId !== undefined && row.statusId !== body.statusId) {
            data.statusId = body.statusId;
            data.statusChangedAt = now;
            data.staleRemindedAt = null;
            Object.assign(data, CLEAR_MUTE);
          }
        if (body.isOverdue !== undefined && row.isOverdue !== body.isOverdue) {
          data.isOverdue = body.isOverdue;
        }
        await tx.case.update({ where: { id: row.id }, data });

        if (body.statusId !== undefined && row.statusId !== body.statusId) {
          if (targetStatus!.isTerminal) {
            await tx.deadline.updateMany({
              where: { caseId: row.id, state: { in: ["PENDING", "OVERDUE"] } },
              data: { state: "CANCELLED", cancelReason: "Обращение переведено в терминальный статус" },
            });
          }
          const eventIdempotencyKey = `bulk-status:${randomUUID()}:${row.id}`;
          await tx.caseEvent.create({
            data: {
              serverId,
              caseId: row.id,
              type: "STATUS_CHANGED",
              idempotencyKey: eventIdempotencyKey,
              payload: toJson({ from: row.statusId, to: body.statusId, bulk: true }),
              actorUserId: request.currentUser!.userId,
            },
          });
        }
      }
      return withdrawn;
    });

    for (const withdrawn of cancelled) await settleCancelledApproval(ctx.messenger, withdrawn);

    if (body.statusId !== undefined) {
      for (const row of statusChanged) {
        await ctx.sync.caseChanged(row.id);
        await applyClaimAccrual(ctx, {
          serverId,
          caseId: row.id,
          previous: row.status?.statKind ?? null,
          next: targetStatus!.statKind,
          actorUserId: request.currentUser!.userId,
        });
        await ctx.messenger.pingStatusRoles(row.id, pingRolesOf(targetStatus!), targetStatus!.name);
        if (isFinalDecision(targetStatus!)) {
          await ctx.messenger.announce(serverId, row.id, targetStatus!.name);
        }
      }
    } else {
      await Promise.all(changed.map((row) => ctx.sync.caseChanged(row.id)));
    }

    await audit(ctx, request, {
      serverId,
      action: "CASES_BULK_UPDATED",
      entity: "case",
      entityId: uniqueCaseIds.join(","),
      summary: `Массовое изменение обращений: ${changed.length} из ${uniqueCaseIds.length}`,
      before: { cases: existing.map((row) => ({ id: row.id, statusId: row.statusId, isOverdue: row.isOverdue })) },
      after: { statusId: body.statusId, isOverdue: body.isOverdue, updated: changed.length },
    });

    return { updated: changed.length };
  });

  app.get("/api/servers/:serverId/cases", view, async (request) => {
    const query = casesQuery.parse(request.query);
    const serverId = request.serverId!;

    const where: Prisma.CaseWhereInput = {
      serverId,
      listedAsCase: true,
      ...(query.statusId ? { statusId: query.statusId } : {}),
      ...(query.overdue ? { isOverdue: true } : {}),
      ...(query.section
        ? { parserConfig: { is: { OR: [{ instance: query.section }, { instance: null, name: query.section }] } } }
        : {}),
      ...(query.memberId
        ? { assignments: { some: { memberId: query.memberId } } }
        : {}),
      ...(query.author
        ? { authorExternalName: { contains: query.author, mode: "insensitive" as const } }
        : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: "insensitive" as const } },
              { authorExternalName: { contains: query.search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      ctx.prisma.case.count({ where }),
      ctx.prisma.case.findMany({
        where,
        orderBy: { [query.sort]: query.direction },
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
        include: {
          status: { select: { id: true, name: true, color: true, stage: true } },
          assignments: {
            where: { activeFlag: true },
            orderBy: { assignedAt: "asc" },
            include: { member: { include: { user: true } } },
          },
        },
      }),
    ]);

    return {
      total,
      page: query.page,
      perPage: query.perPage,
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        url: row.url,
        status: row.status,
        isOverdue: row.isOverdue,
        lastActivityAt: row.lastActivityAt,
        hearingAt: row.hearingAt,
        hearingPlace: row.hearingPlace,
        assignees: orderedAssignees(row.assignments),
      })),
    };
  });

  app.get("/api/servers/:serverId/cases/:id", view, async (request) => {
    const { id } = idParams.parse(request.params);

    const row = await ctx.prisma.case.findFirst({
      where: { id, serverId: request.serverId! },
      include: {
        status: { select: { id: true, name: true, color: true, stage: true } },
        parserConfig: { select: { name: true, displayName: true } },
        remindersMutedBy: { select: { username: true, globalName: true } },
        assignments: {
          where: { activeFlag: true },
          orderBy: { assignedAt: "asc" },
          include: { member: { include: { user: true } } },
        },
        participants: {
          where: { side: { in: ["PLAINTIFF", "PROSECUTOR", "DEFENDANT"] } },
          orderBy: { updatedAt: "desc" },
          select: { side: true, externalName: true, discordUserId: true },
        },
      },
    });

    if (!row) throw new NotFoundError("Обращение", id);
    const assignees = orderedAssignees(row.assignments);

    return {
      id: row.id,
      title: row.title,
      url: row.url,
      status: row.status,
      authorExternalName: row.authorExternalName,
      section: row.parserConfig ? (row.parserConfig.displayName ?? row.parserConfig.name) : null,
      discoveredAt: row.discoveredAt,
      lastActivityAt: row.lastActivityAt,
      statusChangedAt: row.statusChangedAt,
      isOverdue: row.isOverdue,
      assignees,
      remindersMutedUntil: row.remindersMutedUntil,
      remindersMutedAt: row.remindersMutedAt,
      remindersMuteMinutes: row.remindersMuteMinutes,
      remindersMutedBy: row.remindersMutedBy
        ? (row.remindersMutedBy.globalName ?? row.remindersMutedBy.username)
        : null,
      hearingAt: row.hearingAt,
      hearingPlace: row.hearingPlace,
      hearingIsOpen: row.hearingIsOpen,
      presidingMemberId: assignees.find((a) => a.role === "PRESIDING")?.memberId ?? null,
      panelMemberIds: assignees.filter((a) => a.role === "PANEL_JUDGE").map((a) => a.memberId),
      secretaryMemberIds: assignees.filter((a) => a.role === "SECRETARY").map((a) => a.memberId),
      parties: {
        plaintiffs: partiesOf(row.participants, "PLAINTIFF"),
        prosecutor: partiesOf(row.participants, "PROSECUTOR")[0] ?? null,
        defendants: partiesOf(row.participants, "DEFENDANT"),
      },
    };
  });

  // Создание обращения вручную.
  app.post("/api/servers/:serverId/cases", manage, async (request, reply) => {
    const body = createCaseBody.parse(request.body);
    const serverId = request.serverId!;

    if (body.statusId) await requireStatus(ctx, body.statusId, serverId);

    const statusId =
      body.statusId ??
      (
        await ctx.prisma.caseStatus.findFirst({
          where: { serverId, isDefault: true },
          select: { id: true },
        })
      )?.id ??
      null;

    const duplicate = await ctx.prisma.case.findFirst({
      where: { serverId, url: body.url },
      select: { title: true },
    });
    if (duplicate) {
      throw new AppError(
        `Обращение с этой ссылкой уже заведено: «${duplicate.title}»`,
        "CASE_EXISTS",
        409,
      );
    }

    const created = await ctx.prisma.case.create({
      data: {
        serverId,
        externalId: `manual:${stableHash(body.url)}`,
        url: body.url,
        title: body.title,
        authorExternalName: body.authorExternalName ?? null,
        statusId,
        statusChangedAt: new Date(),
        processingState: "PROCESSED",
      },
    });

    await recordEvent(ctx.prisma, {
      serverId,
      caseId: created.id,
      type: "CASE_CREATED",
      payload: { title: body.title, url: body.url },
      actorUserId: request.currentUser!.userId,
    });

    await ctx.sync.caseChanged(created.id);

    await audit(ctx, request, {
      serverId,
      action: "CASE_CREATED",
      entity: "case",
      entityId: created.id,
      summary: `Заведено обращение «${body.title}»`,
      after: { title: body.title, url: body.url },
    });

    reply.code(201);
    return { id: created.id };
  });

  app.patch("/api/servers/:serverId/cases/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = updateCaseBody.parse(request.body);
    const serverId = request.serverId!;

    await requireCase(ctx, id, serverId);
    const previous = await ctx.prisma.case.findUnique({ where: { id }, select: { title: true, url: true } });

    const updated = await ctx.prisma.case.update({ where: { id }, data: body });
    await ctx.sync.caseChanged(id);

    await audit(ctx, request, {
      serverId,
      action: "CASE_UPDATED",
      entity: "case",
      entityId: id,
      summary: `Обращение «${previous?.title ?? updated.title}»: ${
        describeChanges(previous, body, { title: "тема", url: "ссылка на тему" }) || "сохранено без изменений"
      }`,
      before: previous ?? undefined,
      after: body,
    });

    return updated;
  });

  app.delete("/api/servers/:serverId/cases/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const serverId = request.serverId!;

    const existing = await ctx.prisma.case.findFirst({
      where: { id, serverId },
      select: { embedChannelId: true, embedMessageId: true, title: true, url: true, createdAt: true, status: { select: { name: true } } },
    });
    if (!existing) throw new NotFoundError("Обращение", id);

    await ctx.prisma.$transaction(async (tx) => {
      const snapshot = await caseSnapshot(tx, id);
      await tx.case.delete({ where: { id } });
      await audit(ctx, request, {
        serverId,
        action: "CASE_DELETED",
        entity: "case",
        entityId: id,
        summary: `Удалено обращение «${existing.title}»`,
        before: {
          title: existing.title,
          url: existing.url,
          status: existing.status?.name ?? null,
          createdAt: existing.createdAt.toISOString(),
          snapshot,
        },
        db: tx,
      });
    });

    await ctx.sync.caseRemoved({
      serverId,
      embedChannelId: existing.embedChannelId,
      embedMessageId: existing.embedMessageId,
    });

    return { ok: true };
  });

  // Смена статуса.
  app.patch("/api/servers/:serverId/cases/:id/status", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const { statusId } = changeStatusBody.parse(request.body);
    const serverId = request.serverId!;

    const [caseRow, status] = await Promise.all([
      requireCase(ctx, id, serverId),
      requireStatus(ctx, statusId, serverId),
    ]);

    const previousStatus = caseRow.statusId
      ? await ctx.prisma.caseStatus.findUnique({
          where: { id: caseRow.statusId },
          select: { name: true, statKind: true },
        })
      : null;
    const previousStatusName = previousStatus?.name ?? null;

    if (caseRow.statusId === statusId) return { ok: true, changed: false };

    const canDecideSelf = can(
      request.accessGrant ?? { role: request.accessRole!, extraScopes: [] },
      SCOPES.approvalsDecide,
    );

    if (status.requiresApproval && !canDecideSelf) {
      const approval = await ctx.approvals.request({
        serverId,
        caseId: id,
        statusId,
        requestedByUserId: request.currentUser!.userId,
      });

      return { ok: true, changed: false, approvalId: approval.id, awaitingApproval: true };
    }

    const withdrawn = await ctx.prisma.$transaction(async (tx) => {
      await assertCaseStatusUnchanged(tx, id, caseRow.statusId);
      const cancelled = await cancelOpenApprovalIn(tx, id, request.currentUser!.userId);
      await tx.case.update({
        where: { id },
        data: {
          statusId,
          statusChangedAt: new Date(),
          staleRemindedAt: null,
          ...CLEAR_MUTE,
        },
      });

      if (status.isTerminal) {
        await tx.deadline.updateMany({
          where: { caseId: id, state: { in: ["PENDING", "OVERDUE"] } },
          data: { state: "CANCELLED", cancelReason: "Обращение переведено в терминальный статус" },
        });
      }

      await recordEvent(tx, {
        serverId,
        caseId: id,
        type: "STATUS_CHANGED",
        payload: { from: caseRow.statusId, to: statusId },
        actorUserId: request.currentUser!.userId,
      });
      return cancelled;
    });

    await settleCancelledApproval(ctx.messenger, withdrawn);
    await ctx.sync.caseChanged(id);

    await applyClaimAccrual(ctx, {
      serverId,
      caseId: id,
      previous: previousStatus?.statKind ?? null,
      next: status.statKind,
      actorUserId: request.currentUser!.userId,
    });

    if (isFinalDecision(status)) {
      await ctx.messenger.announce(serverId, id, status.name);
    }

    await ctx.messenger.pingStatusRoles(id, pingRolesOf(status), status.name);

    await audit(ctx, request, {
      serverId,
      action: "CASE_STATUS_CHANGED",
      entity: "case",
      entityId: id,
      summary:
        `Статус обращения «${caseRow.title}» изменён` +
        `${previousStatusName ? ` с «${previousStatusName}»` : ""} на «${status.name}»`,
      before: { statusId: caseRow.statusId },
      after: { statusId },
    });

    return { ok: true, changed: true };
  });

  // Назначение заседания.
  app.put("/api/servers/:serverId/cases/:id/hearing", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = hearingBody.parse(request.body);
    const serverId = request.serverId!;

    const caseRow = await requireCase(ctx, id, serverId);
    const when = parseCourtMoment(body.hearingAt);
    if (!when) {
      throw new AppError(
        "Дата и время заседания: «ГГГГ-ММ-ДДTЧЧ:ММ» по московскому времени или ISO-строка с часовым поясом",
        "VALIDATION_ERROR",
        400,
      );
    }

    const previousHearing = await currentHearingState(ctx, id);

    const toParty = (value: { displayName: string; discordUserId?: string | null }) => ({
      displayName: value.displayName,
      discordUserId: value.discordUserId ?? null,
    });

    const rosterGiven =
      body.presidingMemberId !== undefined || body.panelMemberIds !== undefined || body.secretaryMemberIds !== undefined;
    const partiesGiven = body.plaintiffs !== undefined || body.prosecutor !== undefined || body.defendants !== undefined;
    const next: HearingState = {
      hearingAt: when.toISOString(),
      hearingPlace: body.hearingPlace,
      isOpen: body.isOpen ?? previousHearing.isOpen,
      presiding: body.presidingMemberId !== undefined ? body.presidingMemberId : previousHearing.presiding,
      panel: body.panelMemberIds ?? previousHearing.panel,
      secretaries: body.secretaryMemberIds ?? previousHearing.secretaries,
      plaintiffs: body.plaintiffs ? body.plaintiffs.map(toParty) : previousHearing.plaintiffs,
      prosecutor: body.prosecutor !== undefined ? (body.prosecutor ? toParty(body.prosecutor) : null) : previousHearing.prosecutor,
      defendants: body.defendants ? body.defendants.map(toParty) : previousHearing.defendants,
    };

    const fingerprint = stableHash(
      JSON.stringify({
        hearingAt: next.hearingAt,
        hearingPlace: next.hearingPlace,
        isOpen: next.isOpen,
        presiding: next.presiding,
        panel: [...next.panel].sort(),
        secretaries: [...next.secretaries].sort(),
        plaintiffs: next.plaintiffs,
        prosecutor: next.prosecutor,
        defendants: next.defendants,
      }),
    );
    const unchanged = comparableHearing(previousHearing) === comparableHearing(next);

    const result = await saveHearing(ctx.prisma, {
      serverId,
      caseId: id,
      previous: { hearingAt: caseRow.hearingAt, hearingPlace: caseRow.hearingPlace ?? null },
      hearingAt: when,
      hearingPlace: body.hearingPlace,
      extra: { hearingIsOpen: next.isOpen },
      actorUserId: request.currentUser!.userId,
      notice: {
        dedupeKey: `HEARING_SCHEDULED:${unchanged ? `${id}:${fingerprint}` : `${id}:${fingerprint}:${Date.now()}`}`,
        payload: { caseId: id, caseTitle: caseRow.title, caseUrl: caseRow.url },
      },
      within: async (tx) => {
        const inTx = transactional(ctx, tx);
        if (rosterGiven) {
          await applyHearingRoster(inTx, {
            serverId,
            caseId: id,
            actor: {
              userId: request.currentUser!.userId,
              discordUserId: request.currentUser!.discordUserId,
            },
            presidingMemberId: next.presiding,
            panelMemberIds: next.panel,
            secretaryMemberIds: next.secretaries,
          });
        }
        if (partiesGiven) {
          await writeParties(tx, id, {
            PLAINTIFF: next.plaintiffs,
            PROSECUTOR: next.prosecutor ? [next.prosecutor] : [],
            DEFENDANT: next.defendants,
          });
        }
      },
    });
    if (!result.ok) throw new AppError(result.message, "HEARING_SLOT_UNAVAILABLE", 409);

    await ctx.sync.caseChanged(id);

    await audit(ctx, request, {
      serverId,
      action: "CASE_HEARING_SET",
      entity: "case",
      entityId: id,
      summary:
        `Заседание по обращению «${caseRow.title}» назначено на ${formatHearingMoment(when)}` +
        `, место: ${body.hearingPlace}${next.isOpen === false ? ", закрытое" : ""}`,
      after: { hearingAt: when.toISOString(), hearingPlace: body.hearingPlace, isOpen: next.isOpen },
    });

    return { ok: true };
  });

  // Отмена заседания.
  app.delete("/api/servers/:serverId/cases/:id/hearing", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const serverId = request.serverId!;
    const caseRow = await requireCase(ctx, id, serverId);

    const cancelled = await cancelHearing(ctx.prisma, {
      serverId,
      caseId: id,
      previous: { hearingAt: caseRow.hearingAt, hearingPlace: caseRow.hearingPlace ?? null },
      actorUserId: request.currentUser!.userId,
      notice: {
        dedupeKey: `HEARING_SCHEDULED:${id}:cancelled:${Date.now()}`,
        payload: { caseId: id, caseTitle: caseRow.title, caseUrl: caseRow.url },
      },
    });
    if (!cancelled.changed) return { ok: true, changed: false };

    await ctx.sync.caseChanged(id);

    await audit(ctx, request, {
      serverId,
      action: "CASE_HEARING_CLEARED",
      entity: "case",
      entityId: id,
      summary: `Заседание по обращению «${caseRow.title}» отменено`,
      after: null,
    });

    return { ok: true };
  });

  app.post("/api/servers/:serverId/cases/:id/assignments", manage, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const body = assignBody.parse(request.body);

    const result = await assign(ctx, {
      serverId: request.serverId!,
      caseId: id,
      memberId: body.memberId,
      role: body.role,
      actor: request.currentUser!,
      replace: false,
    });

    const named = await describeAssignment(ctx, { caseId: id, memberId: body.memberId });
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "CASE_ASSIGNED",
      entity: "case",
      entityId: id,
      summary: `${named.member} назначен на обращение «${named.caseTitle}» как ${ASSIGNMENT_ROLE_RU[body.role]}`,
      after: { memberId: body.memberId, role: body.role },
    });

    reply.code(result.created ? 201 : 200);
    return result;
  });

  // Замена в составе.
  app.put("/api/servers/:serverId/cases/:id/assignments", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = replaceAssignmentBody.parse(request.body);

    const serverId = request.serverId!;
    const result = await ctx.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "moderation"."cases"
        WHERE id = ${id}::uuid AND server_id = ${serverId}::uuid FOR UPDATE`;
      if (!locked.length) throw new NotFoundError("Обращение", id);
      return replaceAssignment(transactional(ctx, tx), {
        ...body, serverId, caseId: id, actor: request.currentUser!, replace: true,
      });
    });
    if (!result.created && body.replacesMemberId) return { ok: true, created: false };
    if (result.created) notifyOutbox(ctx.prisma, ctx.logger);
    await ctx.sync.caseChanged(id);

    const named = await describeAssignment(ctx, { caseId: id, memberId: body.memberId });
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "CASE_REASSIGNED",
      entity: "case",
      entityId: id,
      summary: result.swap
        ? `${named.member} и ${result.swap.name} обменялись ролями на обращении «${named.caseTitle}»`
        : `${named.member} заменил прежний состав на обращении «${named.caseTitle}» в роли ${ASSIGNMENT_ROLE_RU[body.role]}`,
      after: { memberId: body.memberId, role: body.role, ...(result.swap ? { swap: result.swap } : {}) },
    });

    return { ok: result.ok, created: result.created };
  });

  app.delete("/api/servers/:serverId/cases/:id/assignments/:memberId", manage, async (request) => {

    const { id, memberId } = caseMemberParams.parse(request.params);
    const serverId = request.serverId!;

    await requireCase(ctx, id, serverId);
    const assignments = await ctx.prisma.caseAssignment.findMany({
      where: { caseId: id, memberId, activeFlag: true },
      select: { id: true, role: true, isPresiding: true },
    });

    const removed = await unassign(ctx, {
      caseId: id,
      serverId,
      memberId,
      actorUserId: request.currentUser!.userId,
    });

    await ctx.sync.caseChanged(id);

    const named = await describeAssignment(ctx, { caseId: id, memberId });
    await audit(ctx, request, {
      serverId,
      action: "CASE_UNASSIGNED",
      entity: "case",
      entityId: id,
      summary: `${named.member} снят с обращения «${named.caseTitle}»`,
      before: { assignments },
      after: { memberId },
    });

    return { ok: true, removed };
  });
}

const ASSIGNMENT_ROLE_RU: Record<string, string> = {
  PRESIDING: "председательствующий судья",
  PANEL_JUDGE: "судья коллегии",
  JUDGE: "судья",
  SECRETARY: "секретарь",
};

type AssignKind = "PRESIDING" | "PANEL_JUDGE" | "SECRETARY" | "JUDGE";

interface AssignInput {
  serverId: string;
  caseId: string;
  memberId: string;
  role: AssignKind;
  actor: { userId: string; discordUserId: string };
  replace: boolean;
  replacesMemberId?: string;
}

async function replaceAssignment(ctx: AppContext, input: AssignInput & { expectedMemberRole?: AssignKind | null }): Promise<{
  ok: true;
  created: boolean;
  swap?: { memberId: string; name: string; role: AssignKind };
}> {
  if (!input.replacesMemberId) return assign(ctx, input);
  const rows = await ctx.prisma.caseAssignment.findMany({
    where: { caseId: input.caseId, activeFlag: true },
    orderBy: { assignedAt: "asc" },
    select: {
      memberId: true, role: true, isPresiding: true,
      member: { select: { displayName: true, user: { select: { discordUserId: true, globalName: true, username: true } } } },
    },
  });
  const roster = orderedAssignees(rows);
  const participant = (memberId: string) => {
    const matches = roster.filter((a) => a.memberId === memberId);
    if (!matches.length) return null;
    const { role, displayName } = matches[0]!;
    if (matches.length > 1 || (role !== "PRESIDING" && role !== "PANEL_JUDGE" && role !== "SECRETARY")) {
      throw new AppError("Невозможно однозначно определить роль участника.", "AMBIGUOUS_ASSIGNMENT", 409);
    }
    return { memberId, role, displayName } as const;
  };
  const previous = participant(input.replacesMemberId);
  const selected = participant(input.memberId);
  const selectionChanged = input.expectedMemberRole !== undefined && input.expectedMemberRole !== (selected?.role ?? null);
  if (!previous || selectionChanged || (previous.role !== input.role && !(input.role === "JUDGE" && previous.role !== "SECRETARY"))) {
    throw new AppError("Состав обращения изменился. Обновите страницу и повторите замену.", "ASSIGNMENT_CHANGED", 409);
  }
  if (!selected) return assign(ctx, { ...input, role: previous.role });
  if (previous.role === selected.role) return { ok: true, created: false };

  // Сначала передаём председательство, чтобы один из оставшихся судей
  // не был автоматически выбран председательствующим в середине обмена.
  const [first, second] = selected.role === "PRESIDING" ? [selected, previous] : [previous, selected];
  await unassign(ctx, {
    caseId: input.caseId, serverId: input.serverId, memberId: second.memberId, actorUserId: input.actor.userId,
  });
  await assign(ctx, { ...input, role: first.role, memberId: second.memberId, replacesMemberId: first.memberId });
  await assign(ctx, { ...input, role: second.role, memberId: first.memberId, replace: false, replacesMemberId: undefined });
  return {
    ok: true, created: true,
    swap: { memberId: previous.memberId, name: previous.displayName, role: selected.role },
  };
}

async function ensurePresidingFlag(ctx: AppContext, caseId: string): Promise<string | null> {
  const judges = await ctx.prisma.caseAssignment.findMany({
    where: { caseId, role: "JUDGE", activeFlag: true },
    orderBy: { assignedAt: "asc" },
    select: { id: true, memberId: true, isPresiding: true },
  });
  const flagged = judges.find((j) => j.isPresiding);
  if (flagged) return flagged.memberId;
  const first = judges[0];
  if (!first) return null;
  await ctx.prisma.caseAssignment.update({ where: { id: first.id }, data: { isPresiding: true } });
  return first.memberId;
}

async function assign(
  ctx: AppContext,
  input: AssignInput,
): Promise<{ ok: true; created: boolean }> {
  const [caseRow, server, member] = await Promise.all([
    ctx.prisma.case.findFirst({
      where: { id: input.caseId, serverId: input.serverId },
      select: {
        id: true,
        title: true,
        url: true,
        parserConfig: { select: { name: true, displayName: true } },
      },
    }),
    ctx.prisma.server.findUniqueOrThrow({
      where: { id: input.serverId },
      select: { allowAssignOutsideStaff: true },
    }),
    ctx.prisma.serverMember.findFirst({
      where: { id: input.memberId, serverId: input.serverId },
      include: { positionMembers: { where: { removedAt: null }, select: { id: true } }, user: true },
    }),
  ]);

  if (!caseRow) throw new NotFoundError("Обращение", input.caseId);
  if (!member) throw new NotFoundError("Сотрудник", input.memberId);

  if (member.positionMembers.length === 0 && !server.allowAssignOutsideStaff) {
    throw new AppError(
      "Пользователь не состоит в составе. Добавьте его в должность или разрешите назначать вне состава в настройках.",
      "NOT_IN_STAFF",
      400,
    );
  }

  const dbRole: "JUDGE" | "SECRETARY" = input.role === "SECRETARY" ? "SECRETARY" : "JUDGE";

  const targets = input.replace ? await replacementTargets(ctx, input) : [];

  const presidingBefore = dbRole === "JUDGE" ? await ensurePresidingFlag(ctx, input.caseId) : null;
  const presiding = presidingBefore && !targets.includes(presidingBefore) ? presidingBefore : null;
  const kind: "PRESIDING" | "PANEL_JUDGE" | "SECRETARY" =
    input.role === "JUDGE" ? (presiding && presiding !== input.memberId ? "PANEL_JUDGE" : "PRESIDING") : input.role;

  if (kind === "PRESIDING" && presiding && presiding !== input.memberId) {
    throw new AppError("Председательствующий судья уже назначен — замените его, если нужен другой", "PRESIDING_TAKEN", 409);
  }
  if (kind === "PANEL_JUDGE" && !presiding) {
    throw new AppError("Сначала назначьте председательствующего судью, затем добавляйте судей коллегии", "NO_PRESIDING", 409);
  }

  for (const memberId of targets) {
    await unassign(ctx, { caseId: input.caseId, serverId: input.serverId, memberId, actorUserId: input.actor.userId });
  }

  const existing = await ctx.prisma.caseAssignment.findFirst({
    where: { caseId: input.caseId, memberId: input.memberId, role: dbRole, activeFlag: true },
    select: { id: true, isPresiding: true },
  });

  if (existing) {
    if (dbRole === "JUDGE" && existing.isPresiding !== (kind === "PRESIDING")) {
      await ctx.prisma.caseAssignment.update({ where: { id: existing.id }, data: { isPresiding: kind === "PRESIDING" } });
    }
    await ctx.sync.caseChanged(input.caseId);
    return { ok: true, created: false };
  }

  const eventType =
    kind === "SECRETARY" ? "SECRETARY_ASSIGNED" : kind === "PANEL_JUDGE" ? "COLLEGIAL_JUDGE_ASSIGNED" : "JUDGE_ASSIGNED";

  const assignment = await ctx.prisma.caseAssignment.create({
    data: {
      caseId: input.caseId,
      memberId: input.memberId,
      role: dbRole,
      isPresiding: kind === "PRESIDING",
      assignedById: input.actor.userId,
    },
    select: { id: true },
  });

  await recordEvent(ctx.prisma, {
    serverId: input.serverId,
    caseId: input.caseId,
    type: "JUDGE_ASSIGNED",
    payload: { memberId: input.memberId, role: dbRole, kind, eventType },
    actorUserId: input.actor.userId,
  });

  await enqueue(ctx, input.serverId, eventType, assignment.id, {
    caseId: input.caseId,
    caseTitle: caseRow.title,
    caseUrl: caseRow.url,
    sectionName: caseRow.parserConfig
      ? (caseRow.parserConfig.displayName ?? caseRow.parserConfig.name)
      : null,
    assigneeDiscordId: member.user.discordUserId,
    actorDiscordId: input.actor.discordUserId,
  });

  if (dbRole === "JUDGE") await syncCollegial(ctx, input.caseId);

  await ctx.sync.caseChanged(input.caseId);

  return { ok: true, created: true };
}

async function syncCollegial(ctx: AppContext, caseId: string): Promise<void> {
  const judges = await ctx.prisma.caseAssignment.count({
    where: { caseId, role: "JUDGE", activeFlag: true },
  });

  await ctx.prisma.case.update({ where: { id: caseId }, data: { isCollegial: judges > 1 } });
}

async function replacementTargets(ctx: AppContext, input: AssignInput): Promise<string[]> {
  let targets: string[];
  if (input.replacesMemberId) {
    targets = input.replacesMemberId === input.memberId ? [] : [input.replacesMemberId];
  } else if (input.role === "SECRETARY") {
    const rows = await ctx.prisma.caseAssignment.findMany({
      where: { caseId: input.caseId, role: "SECRETARY", activeFlag: true, memberId: { not: input.memberId } },
      select: { memberId: true },
    });
    targets = rows.map((row) => row.memberId);
  } else if (input.role === "PRESIDING" || input.role === "JUDGE") {
    const presiding = await ensurePresidingFlag(ctx, input.caseId);
    targets = presiding && presiding !== input.memberId ? [presiding] : [];
  } else {
    targets = [];
  }

  return targets;
}

async function unassign(
  ctx: AppContext,
  input: { caseId: string; serverId: string; memberId: string; actorUserId: string },
): Promise<number> {
  const result = await ctx.prisma.caseAssignment.updateMany({
    where: { caseId: input.caseId, memberId: input.memberId, activeFlag: true },
    data: { activeFlag: null, unassignedAt: new Date() },
  });

  if (result.count > 0) {
    await recordEvent(ctx.prisma, {
      serverId: input.serverId,
      caseId: input.caseId,
      type: "JUDGE_UNASSIGNED",
      payload: { memberId: input.memberId },
      actorUserId: input.actorUserId,
    });

    await syncCollegial(ctx, input.caseId);
  }

  return result.count;
}

// Состав по форме заседания.
async function applyHearingRoster(
  ctx: AppContext,
  input: {
    serverId: string;
    caseId: string;
    actor: { userId: string; discordUserId: string };
    presidingMemberId: string | null;
    panelMemberIds: string[];
    secretaryMemberIds: string[];
  },
): Promise<void> {
  const judges = [
    ...(input.presidingMemberId ? [input.presidingMemberId] : []),
    ...input.panelMemberIds,
  ];

  const wantJudges = [...new Set(judges)];
  const wantSecretaries = [...new Set(input.secretaryMemberIds)];

  await syncRole(ctx, input, "JUDGE", wantJudges);
  await syncRole(ctx, input, "SECRETARY", wantSecretaries);

  await ctx.prisma.caseAssignment.updateMany({
    where: { caseId: input.caseId, role: "JUDGE", activeFlag: true },
    data: { isPresiding: false },
  });

  if (input.presidingMemberId) {
    await ctx.prisma.caseAssignment.updateMany({
      where: {
        caseId: input.caseId,
        role: "JUDGE",
        activeFlag: true,
        memberId: input.presidingMemberId,
      },
      data: { isPresiding: true },
    });
  }
}

async function syncRole(
  ctx: AppContext,
  input: { serverId: string; caseId: string; actor: { userId: string; discordUserId: string } },
  role: "JUDGE" | "SECRETARY",
  wanted: string[],
): Promise<void> {
  const current = await ctx.prisma.caseAssignment.findMany({
    where: { caseId: input.caseId, role, activeFlag: true },
    select: { memberId: true },
  });

  const have = new Set(current.map((row) => row.memberId));

  for (const memberId of have) {
    if (wanted.includes(memberId)) continue;

    const removed = await ctx.prisma.caseAssignment.updateMany({
      where: { caseId: input.caseId, memberId, role, activeFlag: true },
      data: { activeFlag: null, unassignedAt: new Date(), isPresiding: false },
    });

    if (removed.count > 0) {
      await recordEvent(ctx.prisma, {
        serverId: input.serverId,
        caseId: input.caseId,
        type: "JUDGE_UNASSIGNED",
        payload: { memberId, role },
        actorUserId: input.actor.userId,
      });
    }
  }

  for (const memberId of wanted) {
    if (have.has(memberId)) continue;

    await assign(ctx, {
      serverId: input.serverId,
      caseId: input.caseId,
      memberId,
      role,
      actor: input.actor,
      replace: false,
    });
  }
}

interface HearingState {
  hearingAt: string | null;
  hearingPlace: string | null;
  isOpen: boolean;
  presiding: string | null;
  panel: string[];
  secretaries: string[];
  plaintiffs: { displayName: string; discordUserId: string | null }[];
  prosecutor: { displayName: string; discordUserId: string | null } | null;
  defendants: { displayName: string; discordUserId: string | null }[];
}

async function currentHearingState(ctx: AppContext, caseId: string): Promise<HearingState> {
  const row = await ctx.prisma.case.findUniqueOrThrow({
    where: { id: caseId },
    select: {
      hearingAt: true,
      hearingPlace: true,
      hearingIsOpen: true,
      assignments: {
        where: { activeFlag: true, role: { in: ["JUDGE", "SECRETARY"] } },
        orderBy: { assignedAt: "asc" },
        select: { memberId: true, role: true, isPresiding: true },
      },
      participants: {
        where: { side: { in: ["PLAINTIFF", "PROSECUTOR", "DEFENDANT"] } },
        select: { side: true, externalName: true, discordUserId: true },
      },
    },
  });

  const judges = row.assignments.filter((a) => a.role === "JUDGE");
  const presiding = judges.find((a) => a.isPresiding) ?? judges[0] ?? null;

  return {
    hearingAt: row.hearingAt?.toISOString() ?? null,
    hearingPlace: row.hearingPlace,
    isOpen: row.hearingIsOpen,
    presiding: presiding?.memberId ?? null,
    panel: judges.filter((a) => a !== presiding).map((a) => a.memberId),
    secretaries: row.assignments.filter((a) => a.role === "SECRETARY").map((a) => a.memberId),
    plaintiffs: partiesOf(row.participants, "PLAINTIFF"),
    prosecutor: partiesOf(row.participants, "PROSECUTOR")[0] ?? null,
    defendants: partiesOf(row.participants, "DEFENDANT"),
  };
}

function comparableHearing(state: HearingState): string {
  const people = (list: { displayName: string; discordUserId: string | null }[]) =>
    list
      .map((p) => `${p.displayName.trim()}|${p.discordUserId?.trim() || ""}`)
      .sort();

  return JSON.stringify({
    ...state,
    presiding: state.presiding,
    panel: [...new Set(state.panel)].filter((m) => m !== state.presiding).sort(),
    secretaries: [...new Set(state.secretaries)].sort(),
    plaintiffs: people(state.plaintiffs),
    prosecutor: state.prosecutor ? people([state.prosecutor]) : null,
    defendants: people(state.defendants),
  });
}

const partiesOf = (
  rows: { side: string; externalName: string; discordUserId: string | null }[],
  side: string,
) =>
  rows
    .filter((row) => row.side === side)
    .map((row) => ({ displayName: row.externalName, discordUserId: row.discordUserId }));

type AssigneeRow = {
  memberId: string;
  role: string;
  isPresiding: boolean;
  member: { displayName: string | null; user: { discordUserId: string; globalName: string | null; username: string } };
};

function orderedAssignees(rows: AssigneeRow[]) {
  const judges = rows.filter((a) => a.role === "JUDGE");
  const presiding = judges.find((a) => a.isPresiding) ?? judges[0];
  const priority: Record<string, number> = { PRESIDING: 0, PANEL_JUDGE: 1, SECRETARY: 2 };
  return rows.map((row) => ({
    memberId: row.memberId,
    role: row.role === "JUDGE" ? (row === presiding ? "PRESIDING" : "PANEL_JUDGE") : row.role,
    discordUserId: row.member.user.discordUserId,
    displayName: row.member.displayName ?? row.member.user.globalName ?? row.member.user.username,
  })).sort((a, b) => (priority[a.role] ?? 3) - (priority[b.role] ?? 3));
}

async function requireCase(ctx: AppContext, id: string, serverId: string) {
  const row = await ctx.prisma.case.findFirst({
    where: { id, serverId },
    select: {
      id: true,
      statusId: true,
      title: true,
      url: true,
      hearingAt: true,
      hearingPlace: true,
    },
  });

  if (!row) throw new NotFoundError("Обращение", id);
  return row;
}


async function requireStatus(ctx: AppContext, id: string, serverId: string) {
  const row = await ctx.prisma.caseStatus.findFirst({
    where: { id, serverId },
    select: {
      id: true,
      name: true,
      isTerminal: true,
      requiresApproval: true,
      pingRoleIds: true,
      statKind: true,
    },
  });
  if (!row) throw new NotFoundError("Статус", id);
  return row;
}

export const CLEAR_MUTE = {
  remindersMutedUntil: null,
  remindersMutedAt: null,
  remindersMuteMinutes: null,
  remindersMutedById: null,
} as const;

// Событие по обращению.
async function recordEvent(
  db: Pick<AppContext["prisma"], "caseEvent">,
  input: {
    serverId: string;
    caseId: string;
    type: string;
    payload: Record<string, unknown>;
    actorUserId: string;
  },
): Promise<{ id: string }> {
  return db.caseEvent.create({
    data: {
      serverId: input.serverId,
      caseId: input.caseId,
      type: input.type,
      idempotencyKey: `manual:${randomUUID()}`,
      payload: toJson(input.payload),
      actorUserId: input.actorUserId,
    },
    select: { id: true },
  });
}

// Уведомление в outbox.
async function enqueue(
  ctx: AppContext,
  serverId: string,
  eventType: string,
  key: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await ctx.prisma.notification.createMany({
    data: [
      {
        serverId,
        eventType,
        dedupeKey: `${eventType}:${key}`,
        payload: toJson(payload),
        status: "PENDING",
      },
    ],
    skipDuplicates: true,
  });

  if (!ctx.deferOutboxSignal) notifyOutbox(ctx.prisma, ctx.logger);
}

function transactional(ctx: AppContext, tx: HearingTx): AppContext {
  return {
    ...ctx,
    prisma: tx as unknown as AppContext["prisma"],
    sync: Object.create(ctx.sync, { caseChanged: { value: async () => undefined } }) as AppContext["sync"],
    deferOutboxSignal: true,
  };
}

async function writeParties(
  tx: HearingTx,
  caseId: string,
  parties: Record<"PLAINTIFF" | "PROSECUTOR" | "DEFENDANT", { displayName: string; discordUserId: string | null }[]>,
): Promise<void> {
  for (const [side, values] of Object.entries(parties) as ["PLAINTIFF" | "PROSECUTOR" | "DEFENDANT", { displayName: string; discordUserId: string | null }[]][]) {
    await tx.caseParticipant.deleteMany({ where: { caseId, side } });
    const rows = [
      ...new Map(
        values
          .filter((value) => value.displayName.trim())
          .map((value) => [
            value.displayName.trim(),
            { caseId, side, externalName: value.displayName.trim(), discordUserId: value.discordUserId?.trim() || null },
          ]),
      ).values(),
    ];
    if (rows.length > 0) await tx.caseParticipant.createMany({ data: rows });
  }
}

export const pingRolesOf = (status: { pingRoleIds?: unknown }): string[] =>
  Array.isArray(status.pingRoleIds) ? status.pingRoleIds.filter((v): v is string => typeof v === "string") : [];

export async function describeAssignment(
  ctx: AppContext,
  input: { caseId: string; memberId: string },
): Promise<{ member: string; caseTitle: string }> {
  const [member, caseRow] = await Promise.all([
    ctx.prisma.serverMember.findUnique({
      where: { id: input.memberId },
      select: { displayName: true, user: { select: { username: true, globalName: true } } },
    }),
    ctx.prisma.case.findUnique({ where: { id: input.caseId }, select: { title: true } }),
  ]);

  return {
    member:
      member?.displayName ??
      member?.user.globalName ??
      member?.user.username ??
      "неизвестный сотрудник",
    caseTitle: caseRow?.title ?? "неизвестное обращение",
  };
}
