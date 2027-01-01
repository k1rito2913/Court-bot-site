import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError, NotFoundError } from "@court/shared";
import type { AppContext } from "../context";
import { avatarRef } from "../avatars";
import type { DirectoryMember } from "@court/notifications";
import { audit, describeChanges } from "../audit";
import { SCOPES, type Guards } from "../middleware/rbac";
import {
  addMemberBody,
  createPositionBody,
  idParams,
  memberParams,
  memberStatusBody,
  reorderBody,
  memberReorderBody,
  updateMemberBody,
  updatePositionBody,
} from "../schemas";

const SIGNATURE_MAX_BYTES = 2 * 1024 * 1024;
const SIGNATURE_URL = /^\/api\/signatures\/([0-9a-fA-F-]{36})$/;
const signatureBody = z.object({
  data: z.string().min(1).max(4 * 1024 * 1024),
});
const honorableBody = z.object({ honorable: z.boolean() });

type SignatureMime = "image/png" | "image/jpeg" | "image/webp";

function sniffImage(bytes: Buffer): SignatureMime | null {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (bytes.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

type DesignProfile = { honorable: boolean; signatureImage: string | null };

async function designProfiles(ctx: AppContext, userIds: string[]): Promise<Map<string, DesignProfile>> {
  if (userIds.length === 0) return new Map();
  const rows = await ctx.prisma.profile.findMany({
    where: { userId: { in: userIds } },
    select: { userId: true, honorable: true, signatureImage: true },
  });
  return new Map(rows.map((row) => [row.userId, row]));
}

function designFields(serverId: string, memberId: string, profile: DesignProfile | undefined) {
  const signatureId = SIGNATURE_URL.exec(profile?.signatureImage ?? "")?.[1] ?? null;
  return {
    honorable: Boolean(profile?.honorable),
    hasSignature: Boolean(profile?.signatureImage),
    signatureUrl: signatureId ? `/api/servers/${serverId}/members/${memberId}/signature?v=${signatureId}` : null,
  };
}

// Состав.
export function registerStaffRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const view = { preHandler: guards.requireServerAccess(SCOPES.staffView) };
  const manage = { preHandler: guards.requireServerAccess(SCOPES.staffManage) };
  const manageUpload = { ...manage, bodyLimit: 4 * 1024 * 1024 };

  app.get("/api/servers/:serverId/positions", view, async (request) => {
    const positions = await ctx.prisma.position.findMany({
      where: { serverId: request.serverId!, deletedAt: null },
      orderBy: { sortOrder: "asc" },
      include: {
        members: {
          where: { removedAt: null, member: { isActive: true } },
          orderBy: { sortOrder: "asc" },
          include: { member: { include: { user: true } } },
        },
      },
    });

    const design = await designProfiles(
      ctx,
      positions.flatMap((p) => p.members.map((pm) => pm.member.userId)),
    );

    return positions.map((p) => ({
      id: p.id,
      name: p.name,
      sortOrder: p.sortOrder,
      members: p.members.map((pm) => ({
        memberId: pm.memberId,
        discordUserId: pm.member.user.discordUserId,
        isLocalOnly: pm.member.user.isLocalOnly,
        username: pm.member.user.username,
        displayName: pm.member.displayName ?? pm.member.user.globalName,
        forumUsername: pm.member.forumUsername,
        passportNumber: pm.member.passportNumber,
        avatarUrl: avatarRef(pm.member.user),
        joinedAt: pm.member.joinedAt,
        ...designFields(request.serverId!, pm.memberId, design.get(pm.member.userId)),
      })),
    }));
  });

  app.post("/api/servers/:serverId/positions", manage, async (request, reply) => {
    const body = createPositionBody.parse(request.body);
    const serverId = request.serverId!;

    const max = await ctx.prisma.position.aggregate({
      where: { serverId },
      _max: { sortOrder: true },
    });

    const sortOrder = body.sortOrder ?? (max._max.sortOrder ?? 0) + 10;

    const created = await ctx.prisma.position.create({
      data: {
        serverId,
        name: body.name,
        description: body.description ?? null,
        sortOrder,
        displayOptions: body.displayOptions ?? {},
      },
    });

    await ctx.sync.staffChanged(serverId);

    await audit(ctx, request, {
      serverId,
      action: "POSITION_CREATED",
      entity: "position",
      entityId: created.id,
      summary: `Создана должность «${created.name}»`,
      after: { name: created.name, description: created.description, sortOrder: created.sortOrder },
    });

    reply.code(201);
    return created;
  });

  app.patch("/api/servers/:serverId/positions/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = updatePositionBody.parse(request.body);
    const serverId = request.serverId!;

    await requirePosition(ctx, id, serverId);
    const previous = await ctx.prisma.position.findUnique({ where: { id } });

    const updated = await ctx.prisma.position.update({ where: { id }, data: body });
    await ctx.sync.staffChanged(serverId);

    const changes = describeChanges(previous as unknown as Record<string, unknown>, body as Record<string, unknown>, {
      name: "название",
      description: "описание",
      sortOrder: "порядок",
      displayOptions: "оформление",
    });
    if (changes) {
      await audit(ctx, request, {
        serverId,
        action: "POSITION_UPDATED",
        entity: "position",
        entityId: id,
        summary: `Должность «${previous?.name ?? updated.name}»: ${changes}`,
        before: previous ? Object.fromEntries(Object.keys(body).map((k) => [k, (previous as Record<string, unknown>)[k]])) : undefined,
        after: body,
      });
    }

    return updated;
  });

  app.delete("/api/servers/:serverId/positions/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const serverId = request.serverId!;

    await requirePosition(ctx, id, serverId);
    const position = await ctx.prisma.position.findUnique({
      where: { id },
      select: { name: true, _count: { select: { members: { where: { removedAt: null } } } } },
    });

    await ctx.prisma.position.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });

    await ctx.sync.staffChanged(serverId);

    await audit(ctx, request, {
      serverId,
      action: "POSITION_DELETED",
      entity: "position",
      entityId: id,
      summary: `Удалена должность «${position?.name ?? id}»${position?._count.members ? ` (сотрудников в ней: ${position._count.members})` : ""}`,
      before: { name: position?.name ?? null, members: position?._count.members ?? 0 },
    });

    return { ok: true };
  });

  app.post("/api/servers/:serverId/positions/reorder", manage, async (request) => {
    const { orderedIds } = reorderBody.parse(request.body);
    const serverId = request.serverId!;
    const previous = await ctx.prisma.position.findMany({
      where: { serverId, deletedAt: null },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true },
    });

    await ctx.prisma.$transaction(
      orderedIds.map((id, index) =>
        ctx.prisma.position.updateMany({
          where: { id, serverId },
          data: { sortOrder: (index + 1) * 10 },
        }),
      ),
    );

    await ctx.sync.staffChanged(serverId);

    const names = new Map(previous.map((p) => [p.id, p.name]));
    const order = orderedIds.map((id) => names.get(id)).filter((n): n is string => Boolean(n));
    await audit(ctx, request, {
      serverId,
      action: "POSITIONS_REORDERED",
      entity: "position",
      summary: `Изменён порядок должностей: ${order.join(" → ")}`.slice(0, 500),
      before: { order: previous.map((p) => p.name) },
      after: { order },
    });

    return { ok: true };
  });

  // Перетаскивание сотрудника.
  app.post("/api/servers/:serverId/positions/:id/members/reorder", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const { orderedIds } = memberReorderBody.parse(request.body);
    const serverId = request.serverId!;

    await requirePosition(ctx, id, serverId);

    const allowed = await ctx.prisma.serverMember.findMany({
      where: { id: { in: orderedIds }, serverId, isActive: true },
      select: { id: true },
    });
    const allowedIds = new Set(allowed.map((row) => row.id));
    const targets = orderedIds.filter((memberId) => allowedIds.has(memberId));

    const position = await ctx.prisma.position.findUnique({ where: { id }, select: { name: true } });
    const beforeRows = await ctx.prisma.positionMember.findMany({
      where: { positionId: id, removedAt: null },
      orderBy: { sortOrder: "asc" },
      select: { memberId: true },
    });
    const beforeIds = beforeRows.map((row) => row.memberId);
    const incomingFrom = await ctx.prisma.positionMember.findMany({
      where: { memberId: { in: targets.filter((m) => !beforeIds.includes(m)) }, removedAt: null, positionId: { not: id } },
      select: { memberId: true, position: { select: { name: true } } },
    });

    await ctx.prisma.$transaction(async (tx) => {
      for (const [index, memberId] of targets.entries()) {
        await tx.positionMember.upsert({
          where: { positionId_memberId: { positionId: id, memberId } },
          update: { removedAt: null, sortOrder: (index + 1) * 10 },
          create: {
            positionId: id,
            memberId,
            sortOrder: (index + 1) * 10,
            assignedById: request.currentUser!.userId,
          },
        });
      }

      if (targets.length > 0) {
        await tx.positionMember.updateMany({
          where: { memberId: { in: targets }, removedAt: null, positionId: { not: id } },
          data: { removedAt: new Date() },
        });
      }

      await tx.positionMember.updateMany({
        where: { positionId: id, removedAt: null, memberId: { notIn: targets } },
        data: { removedAt: new Date() },
      });
    });

    await ctx.sync.staffChanged(serverId);

    const names = await memberNames(ctx, [...new Set([...beforeIds, ...targets])]);
    const nameOf = (memberId: string) => names.get(memberId) ?? "сотрудник";
    const added = targets.filter((m) => !beforeIds.includes(m));
    const removed = beforeIds.filter((m) => !targets.includes(m));
    const from = new Map(incomingFrom.map((row) => [row.memberId, row.position.name]));
    const changes = [
      added.length ? `${added.length > 1 ? "добавлены" : "добавлен(а)"} ${added.map((m) => `${nameOf(m)}${from.get(m) ? ` (из «${from.get(m)}»)` : ""}`).join(", ")}` : "",
      removed.length ? `${removed.length > 1 ? "убраны" : "убран(а)"} ${removed.map(nameOf).join(", ")}` : "",
      !added.length && !removed.length ? `изменён порядок: ${targets.map(nameOf).join(" → ")}` : "",
    ].filter(Boolean);

    await audit(ctx, request, {
      serverId,
      action: "POSITION_MEMBERS_REORDERED",
      entity: "position",
      entityId: id,
      summary: `Должность «${position?.name ?? "—"}»: ${changes.join("; ")}. Сейчас в должности: ${targets.length} чел.`,
      before: { members: beforeIds.map(nameOf) },
      after: { members: targets.map(nameOf), orderedIds: targets },
    });

    return { ok: true, count: targets.length };
  });

  app.post("/api/servers/:serverId/positions/:id/members", manage, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const body = addMemberBody.parse(request.body);
    const serverId = request.serverId!;

    await requirePosition(ctx, id, serverId);

    const server = await ctx.prisma.server.findUniqueOrThrow({
      where: { id: serverId },
      select: { discordGuildId: true },
    });

    const discordUserId = body.discordUserId
      ? body.discordUserId
      : (await ctx.discord.searchByUsername(server.discordGuildId, body.username!))[0]
          ?.discordUserId;

    if (!discordUserId) {
      throw new AppError(
        `Пользователь «${body.username}» не найден в Discord. ` +
          "Укажите его Discord ID — по нему поиск работает и вне сервера.",
        "NOT_FOUND",
        404,
      );
    }

    const profile = await ctx.discord.fetchUser(discordUserId);
    const fromDiscord = profile
      ? { username: profile.username, globalName: profile.globalName, avatarUrl: profile.avatarUrl }
      : null;

    const user = await ctx.prisma.user.upsert({
      where: { discordUserId },
      update: fromDiscord ?? {},
      create: { discordUserId, ...(fromDiscord ?? { username: discordUserId }) },
    });

    const previous = await ctx.prisma.serverMember.findUnique({
      where: { serverId_userId: { serverId, userId: user.id } },
      select: { isActive: true },
    });
    const member = await ctx.prisma.serverMember.upsert({
      where: { serverId_userId: { serverId, userId: user.id } },
      update: {
        isActive: true,
        leftAt: null,
        ...(previous && !previous.isActive ? { joinedAt: new Date() } : {}),
        ...(body.forumUsername ? { forumUsername: body.forumUsername } : {}),
        ...(body.displayName ? { displayName: body.displayName } : {}),
      },
      create: {
        serverId,
        userId: user.id,
        forumUsername: body.forumUsername ?? null,
        displayName: body.displayName ?? profile?.globalName ?? profile?.username ?? null,
      },
    });
    await ctx.prisma.$executeRaw`UPDATE "server_members" SET "is_dismissed" = false, "deleted_at" = NULL WHERE "id" = ${member.id}::uuid`;

    const moved = await ctx.prisma.$transaction(async (tx) => {
      const previous = await tx.positionMember.findMany({
        where: { memberId: member.id, removedAt: null, positionId: { not: id } },
        select: { position: { select: { name: true } } },
      });

      await tx.positionMember.updateMany({
        where: { memberId: member.id, removedAt: null, positionId: { not: id } },
        data: { removedAt: new Date() },
      });

      await tx.positionMember.upsert({
        where: { positionId_memberId: { positionId: id, memberId: member.id } },
        update: { removedAt: null, assignedById: request.currentUser!.userId },
        create: { positionId: id, memberId: member.id, assignedById: request.currentUser!.userId },
      });

      return previous.map((row) => row.position.name);
    });

    await ctx.sync.staffChanged(serverId);

    await audit(ctx, request, {
      serverId,
      action: "MEMBER_ADDED",
      entity: "member",
      entityId: member.id,
      summary:
        `В состав добавлен ${user.globalName ?? user.username} ` +
        `(${user.username}, ID ${discordUserId})` +
        (moved.length > 0 ? `, снят с должности «${moved.join("», «")}»` : ""),
    });

    reply.code(201);
    return { memberId: member.id, discordUserId: user.discordUserId, movedFrom: moved };
  });

  app.delete("/api/servers/:serverId/positions/:id/members/:memberId", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const { memberId } = memberParams.parse({
      serverId: request.serverId!,
      memberId: (request.params as { memberId: string }).memberId,
    });

    const serverId = request.serverId!;
    await requirePosition(ctx, id, serverId);
    await requireMember(ctx, memberId, serverId);

    const result = await ctx.prisma.$transaction(async (tx) => {
      const removedAt = new Date();

      const deleted = await tx.positionMember.updateMany({
        where: { positionId: id, memberId, removedAt: null },
        data: { removedAt },
      });
      if (deleted.count === 0) return { deleted: 0, deactivated: false, affectedCaseIds: [] as string[] };

      const remaining = await tx.positionMember.count({
        where: { memberId, removedAt: null, position: { deletedAt: null } },
      });

      if (remaining > 0) return { deleted: deleted.count, deactivated: false, affectedCaseIds: [] as string[] };

      const affected = await tx.caseAssignment.findMany({
        where: { memberId, activeFlag: true },
        select: { caseId: true },
      });

      await tx.caseAssignment.updateMany({
        where: { memberId, activeFlag: true },
        data: { activeFlag: null, unassignedAt: new Date(), reason: "Сотрудник снят с состава" },
      });
      await tx.serverMember.update({
        where: { id: memberId },
        data: { isActive: false, leftAt: removedAt },
      });

      return { deleted: deleted.count, deactivated: true, affectedCaseIds: affected.map((row) => row.caseId) };
    });

    await ctx.sync.staffChanged(serverId);
    for (const caseId of result.affectedCaseIds) await ctx.sync.publishCaseCard(caseId);

    await audit(ctx, request, {
      serverId,
      action: result.deactivated ? "MEMBER_REMOVED" : "MEMBER_POSITION_REMOVED",
      entity: "member",
      entityId: memberId,
      summary: result.deactivated
        ? "Сотрудник полностью снят с состава и перемещён во вкладку «Отстранённые»"
        : "Сотрудник снят с одной должности",
    });

    return { ok: true, deactivated: result.deactivated };
  });

  app.patch("/api/servers/:serverId/members/:memberId", manage, async (request) => {
    const { memberId } = memberParams.parse(request.params);
    const body = updateMemberBody.parse(request.body);
    const serverId = request.serverId!;

    const member = await requireStaffMember(ctx, memberId, serverId);
    const previous = await ctx.prisma.serverMember.findUnique({
      where: { id: memberId },
      select: { forumUsername: true, displayName: true, passportNumber: true },
    });

    if (body.forumUsername) {
      const clash = await ctx.prisma.serverMember.findFirst({
        where: {
          serverId,
          forumUsername: { equals: body.forumUsername, mode: "insensitive" },
          id: { not: memberId },
        },
        include: { user: true },
      });

      if (clash) {
        throw new AppError(
          `Ник «${body.forumUsername}» уже закреплён за ${clash.displayName ?? clash.user.username}`,
          "FORUM_NAME_TAKEN",
          409,
        );
      }
    }

    const updated = await ctx.prisma.serverMember.update({ where: { id: memberId }, data: body });
    await ctx.sync.staffChanged(serverId);

    const changes = describeChanges(previous, body as Record<string, unknown>, {
      displayName: "имя",
      forumUsername: "ник на форуме",
      passportNumber: "паспорт",
    }, { passportNumber: (v) => (v ? "указан" : "—") });
    if (changes) {
      await audit(ctx, request, {
        serverId,
        action: "MEMBER_UPDATED",
        entity: "member",
        entityId: memberId,
        summary: `Сотрудник ${member.name}: ${changes}`,
        before: { displayName: previous?.displayName ?? null, forumUsername: previous?.forumUsername ?? null, passport: Boolean(previous?.passportNumber) },
        after: {
          ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
          ...(body.forumUsername !== undefined ? { forumUsername: body.forumUsername } : {}),
          ...(body.passportNumber !== undefined ? { passport: Boolean(body.passportNumber) } : {}),
        },
      });
    }

    return updated;
  });

  // Удаление из состава.
  app.delete("/api/servers/:serverId/members/:memberId", manage, async (request) => {
    const { memberId } = memberParams.parse(request.params);
    const serverId = request.serverId!;

    const member = await requireStaffMember(ctx, memberId, serverId);

    const unassignedFrom = await removeMember(ctx, serverId, memberId, false);

    await audit(ctx, request, {
      serverId,
      action: "MEMBER_REMOVED",
      entity: "member",
      entityId: memberId,
      summary: `Сотрудник ${member.name} выведен из состава (отстранён)`,
      after: { unassignedFrom },
    });

    return { ok: true, unassignedFrom };
  });

  // Поиск пользователя Discord.
  app.get("/api/servers/:serverId/discord/lookup", view, async (request) => {
    const { q } = request.query as { q?: string };
    const query = (q ?? "").trim();
    if (query.length < 2) return [];

    const server = await ctx.prisma.server.findUniqueOrThrow({
      where: { id: request.serverId! },
      select: { discordGuildId: true },
    });

    const byId = /^\d{17,20}$/.test(query);
    let found: (DirectoryMember & { unresolved?: boolean })[] = byId
      ? [await ctx.discord.fetchUser(query)].filter((u) => u !== null)
      : await ctx.discord.searchByUsername(server.discordGuildId, query);

    if (byId && found.length === 0) {
      const saved = await ctx.prisma.user.findUnique({
        where: { discordUserId: query },
        select: { discordUserId: true, username: true, globalName: true, avatarUrl: true, isLocalOnly: true },
      });
      found = [
        saved
          ? { discordUserId: saved.discordUserId, username: saved.username, globalName: saved.globalName, nickname: null, avatarUrl: avatarRef(saved), isBot: false }
          : { discordUserId: query, username: query, globalName: null, nickname: null, avatarUrl: avatarRef({ discordUserId: query }), isBot: false, unresolved: true },
      ];
    }

    for (const user of found) {
      if (user.isBot) continue;
      const fromDiscord = user.unresolved ? null : { username: user.username, globalName: user.globalName, ...(user.avatarUrl?.startsWith("https://") ? { avatarUrl: user.avatarUrl } : {}) };
      await ctx.prisma.user
        .upsert({
          where: { discordUserId: user.discordUserId },
          update: fromDiscord ?? {},
          create: { discordUserId: user.discordUserId, ...(fromDiscord ?? { username: user.discordUserId }) },
        })
        .catch((err: unknown) => ctx.logger.warn({ discordUserId: user.discordUserId, err: String(err) }, "Не удалось сохранить найденного пользователя"));
    }

    const known = await ctx.prisma.serverMember.findMany({
      where: {
        serverId: request.serverId!,
        isActive: true,
        user: { discordUserId: { in: found.map((u) => u.discordUserId) } },
      },
      select: { id: true, user: { select: { discordUserId: true } } },
    });

    const byDiscordId = new Map(known.map((m) => [m.user.discordUserId, m.id]));

    return found.map((user) => ({
      ...user,
      memberId: byDiscordId.get(user.discordUserId) ?? null,
      inStaff: byDiscordId.has(user.discordUserId),
    }));
  });

  // Кандидаты в состав.
  app.get("/api/servers/:serverId/discord/candidates", view, async (request) => {
    const serverId = request.serverId!;
    const server = await ctx.prisma.server.findUniqueOrThrow({ where: { id: serverId }, select: { discordGuildId: true } });

    const [guildMembers, known, active] = await Promise.all([
      ctx.discord.listMembers(server.discordGuildId),
      ctx.prisma.user.findMany({
        where: { isLocalOnly: false },
        select: { discordUserId: true, username: true, globalName: true, avatarUrl: true },
        orderBy: { updatedAt: "desc" },
        take: 2000,
      }),
      ctx.prisma.serverMember.findMany({
        where: { serverId, isActive: true },
        select: { id: true, user: { select: { discordUserId: true } } },
      }),
    ]);

    const staff = new Map(active.map((m) => [m.user.discordUserId, m.id]));
    const byId = new Map<string, { discordUserId: string; username: string; globalName: string | null; nickname: string | null; avatarUrl: string | null }>();
    for (const m of guildMembers) byId.set(m.discordUserId, { discordUserId: m.discordUserId, username: m.username, globalName: m.globalName, nickname: m.nickname, avatarUrl: m.avatarUrl });
    for (const u of known) if (!byId.has(u.discordUserId)) byId.set(u.discordUserId, { ...u, avatarUrl: avatarRef(u), nickname: null });

    return [...byId.values()]
      .map((u) => ({ ...u, memberId: staff.get(u.discordUserId) ?? null, inStaff: staff.has(u.discordUserId) }))
      .sort((a, b) => Number(a.inStaff) - Number(b.inStaff) || a.username.localeCompare(b.username));
  });

  app.delete("/api/servers/:serverId/members/:memberId/permanent", manage, async (request) => {
    const { memberId } = memberParams.parse(request.params);
    const serverId = request.serverId!;
    await requireMember(ctx, memberId, serverId);

    const member = await ctx.prisma.serverMember.findUniqueOrThrow({ where: { id: memberId }, include: { user: true } });
    const dismissed = await dismissedIds(ctx, serverId);
    if (member.isActive || !dismissed.has(memberId)) {
      throw new AppError("Удалить можно только уволенного сотрудника", "MEMBER_NOT_DISMISSED", 409);
    }

    await ctx.prisma.$executeRaw`UPDATE "server_members" SET "deleted_at" = NOW() WHERE "id" = ${memberId}::uuid`;
    await audit(ctx, request, {
      serverId,
      action: "MEMBER_DELETED",
      entity: "member",
      entityId: memberId,
      summary: `Уволенный сотрудник ${member.displayName ?? member.user.username} удалён из состава`,
    });
    return { ok: true };
  });

  // Выбывшие из состава.
  app.get("/api/servers/:serverId/removed-members", view, async (request) => {
    const members = await ctx.prisma.serverMember.findMany({
      where: { serverId: request.serverId!, isActive: false },
      orderBy: { leftAt: "desc" },
      include: {
        user: true,
        positionMembers: {
          where: { removedAt: { not: null }, position: { serverId: request.serverId! } },
          orderBy: { position: { sortOrder: "asc" } },
          select: {
            removedAt: true,
            position: { select: { id: true, name: true, deletedAt: true } },
          },
        },
      },
      take: 100,
    });
    const dismissed = await dismissedIds(ctx, request.serverId!);
    const deleted = await deletedIds(ctx, request.serverId!);

    return members.filter((m) => !deleted.has(m.id)).map((m) => ({
      memberId: m.id,
      discordUserId: m.user.discordUserId,
      isLocalOnly: m.user.isLocalOnly,
      username: m.user.username,
      displayName: m.displayName ?? m.user.globalName,
      forumUsername: m.forumUsername,
      passportNumber: m.passportNumber,
      avatarUrl: avatarRef(m.user),
      leftAt: m.leftAt,
      dismissed: dismissed.has(m.id),
      // Как при восстановлении, учитываем только назначения, закрытые при выбытии.
      positions: m.positionMembers
        .filter(({ removedAt, position }) =>
          m.leftAt && removedAt?.getTime() === m.leftAt.getTime() &&
          (position.deletedAt === null || position.deletedAt > m.leftAt),
        )
        .map(({ position }) => ({ id: position.id, name: position.name })),
    }));
  });

  app.post("/api/servers/:serverId/members/:memberId/restore", manage, async (request) => {
    const { memberId } = memberParams.parse(request.params);
    const serverId = request.serverId!;
    await requireMember(ctx, memberId, serverId);

    const restored = await restoreMember(ctx, serverId, memberId);

    await audit(ctx, request, {
      serverId,
      action: "MEMBER_RESTORED",
      entity: "member",
      entityId: memberId,
      summary: `Сотрудник ${restored.displayName ?? restored.user.username} возвращён в состав`,
    });

    return { ok: true, memberId };
  });

  // Статус сотрудника.
  app.put("/api/servers/:serverId/members/:memberId/status", manage, async (request) => {
    const { memberId } = memberParams.parse(request.params);
    const { status } = memberStatusBody.parse(request.body);
    const serverId = request.serverId!;
    await requireMember(ctx, memberId, serverId);

    const { current, name } = await changeMemberStatus(ctx, serverId, memberId, status);
    if (current === status) return { ok: true, status };

    await audit(ctx, request, {
      serverId,
      action: status === "ACTIVE" ? "MEMBER_RESTORED" : "MEMBER_STATUS_CHANGED",
      entity: "member",
      entityId: memberId,
      summary: `Сотрудник ${name}: статус «${MEMBER_STATUS_LABELS[current]}» → «${MEMBER_STATUS_LABELS[status]}»`,
      before: { status: current },
      after: { status },
    });

    return { ok: true, status };
  });

  // Статус «Достопочтенный».
  app.put("/api/servers/:serverId/members/:memberId/honorable", manage, async (request) => {
    const { memberId } = memberParams.parse(request.params);
    const { honorable } = honorableBody.parse(request.body);
    const serverId = request.serverId!;
    const member = await requireActiveMember(ctx, memberId, serverId);

    const before = await ctx.prisma.profile.findUnique({
      where: { userId: member.userId },
      select: { honorable: true },
    });
    const was = Boolean(before?.honorable);

    if (was === honorable) {
      request.auditWritten = true;
      return { ok: true, honorable, changed: false };
    }

    await ctx.prisma.profile.upsert({
      where: { userId: member.userId },
      update: { honorable },
      create: { userId: member.userId, honorable },
    });

    await audit(ctx, request, {
      serverId,
      action: honorable ? "MEMBER_HONORABLE_GRANTED" : "MEMBER_HONORABLE_REVOKED",
      entity: "member",
      entityId: memberId,
      summary: honorable
        ? `Присвоен статус Достопочтенного: ${member.name}`
        : `Снят статус Достопочтенного: ${member.name}`,
      before: { honorable: was },
      after: { honorable },
    });

    return { ok: true, honorable, changed: true };
  });

  app.get("/api/servers/:serverId/members/:memberId/signature", view, async (request, reply) => {
    const { memberId } = memberParams.parse(request.params);
    const member = await requireStaffMember(ctx, memberId, request.serverId!);

    const profile = await ctx.prisma.profile.findUnique({
      where: { userId: member.userId },
      select: { signatureImage: true },
    });
    const signatureId = SIGNATURE_URL.exec(profile?.signatureImage ?? "")?.[1];
    const row = signatureId
      ? await ctx.prisma.userSignature.findUnique({
          where: { id: signatureId },
          select: { userId: true, data: true, mimeType: true },
        })
      : null;
    if (!row || row.userId !== member.userId) throw new NotFoundError("Подпись", memberId);

    return reply
      .header("Content-Type", row.mimeType)
      .header("Cache-Control", "private, max-age=3600")
      .header("Content-Disposition", "inline")
      .header("X-Content-Type-Options", "nosniff")
      .send(Buffer.from(row.data, "base64"));
  });

  // Загрузка подписи.
  app.post("/api/servers/:serverId/members/:memberId/signature", manageUpload, async (request, reply) => {
    const { memberId } = memberParams.parse(request.params);
    const raw = request.body;
    request.body = { data: "[изображение]" };
    const body = signatureBody.parse(raw);
    const serverId = request.serverId!;
    const member = await requireActiveMember(ctx, memberId, serverId);

    const bytes = Buffer.from(body.data.replace(/^data:[^,]*,/, ""), "base64");
    if (bytes.length === 0) throw new AppError("Выберите файл", "VALIDATION_ERROR", 400);
    if (bytes.length > SIGNATURE_MAX_BYTES) {
      throw new AppError("Размер файла не должен превышать 2 МБ", "VALIDATION_ERROR", 400);
    }
    const mimeType = sniffImage(bytes);
    if (!mimeType) {
      throw new AppError("Неподдерживаемый формат изображения: загрузите PNG, JPEG или WebP", "VALIDATION_ERROR", 400);
    }

    const signatureId = await ctx.prisma.$transaction(async (tx) => {
      await tx.userSignature.updateMany({
        where: { userId: member.userId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      const created = await tx.userSignature.create({
        data: {
          userId: member.userId,
          title: "Подпись",
          mimeType,
          data: bytes.toString("base64"),
          hash: createHash("sha256").update(bytes).digest("hex"),
        },
        select: { id: true },
      });
      const url = `/api/signatures/${created.id}`;
      await tx.profile.upsert({
        where: { userId: member.userId },
        update: { signatureImage: url },
        create: { userId: member.userId, signatureImage: url },
      });
      return created.id;
    });

    await audit(ctx, request, {
      serverId,
      action: "MEMBER_SIGNATURE_UPLOADED",
      entity: "member",
      entityId: memberId,
      summary: `Загружена подпись: ${member.name}`,
    });

    reply.code(201);
    return {
      ok: true,
      hasSignature: true,
      signatureUrl: `/api/servers/${serverId}/members/${memberId}/signature?v=${signatureId}`,
    };
  });

  // Удаление подписи.
  app.delete("/api/servers/:serverId/members/:memberId/signature", manage, async (request) => {
    const { memberId } = memberParams.parse(request.params);
    const serverId = request.serverId!;
    const member = await requireStaffMember(ctx, memberId, serverId);

    await ctx.prisma.$transaction(async (tx) => {
      await tx.userSignature.updateMany({
        where: { userId: member.userId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      await tx.profile.upsert({
        where: { userId: member.userId },
        update: { signatureImage: null },
        create: { userId: member.userId },
      });
    });

    await audit(ctx, request, {
      serverId,
      action: "MEMBER_SIGNATURE_REMOVED",
      entity: "member",
      entityId: memberId,
      summary: `Убрана подпись: ${member.name}`,
    });

    return { ok: true };
  });

  app.get("/api/servers/:serverId/members", view, async (request) => {
    const { q } = request.query as { q?: string };
    const search = (q ?? "").trim();

    const members = await ctx.prisma.serverMember.findMany({
      where: {
        serverId: request.serverId!,
        isActive: true,
        ...(search
          ? {
              OR: [
                { displayName: { contains: search, mode: "insensitive" as const } },
                { forumUsername: { contains: search, mode: "insensitive" as const } },
                { user: { username: { contains: search, mode: "insensitive" as const } } },
                { user: { discordUserId: search } },
              ],
            }
          : {}),
      },
      include: {
        user: true,
        positionMembers: { where: { removedAt: null }, include: { position: true } },
      },
      take: 100,
    });

    const design = await designProfiles(ctx, members.map((m) => m.userId));

    return members.map((m) => ({
      memberId: m.id,
      discordUserId: m.user.discordUserId,
      isLocalOnly: m.user.isLocalOnly,
      username: m.user.username,
      displayName: m.displayName ?? m.user.globalName,
      forumUsername: m.forumUsername,
      passportNumber: m.passportNumber,
      avatarUrl: avatarRef(m.user),
      joinedAt: m.joinedAt,
      ...designFields(request.serverId!, m.id, design.get(m.userId)),
      positions: m.positionMembers
        .filter((pm) => pm.position.deletedAt === null)
        .map((pm) => ({ id: pm.position.id, name: pm.position.name })),
    }));
  });
}

async function requirePosition(ctx: AppContext, id: string, serverId: string): Promise<void> {
  const found = await ctx.prisma.position.findFirst({
    where: { id, serverId, deletedAt: null },
    select: { id: true },
  });
  if (!found) throw new NotFoundError("Должность", id);
}

async function requireMember(ctx: AppContext, id: string, serverId: string): Promise<void> {
  const found = await ctx.prisma.serverMember.findFirst({
    where: { id, serverId },
    select: { id: true },
  });
  if (!found) throw new NotFoundError("Сотрудник", id);
}

async function requireStaffMember(ctx: AppContext, id: string, serverId: string) {
  const found = await ctx.prisma.serverMember.findFirst({
    where: { id, serverId },
    select: { userId: true, isActive: true, displayName: true, user: { select: { globalName: true, username: true } } },
  });
  if (!found) throw new NotFoundError("Сотрудник", id);
  return {
    userId: found.userId,
    isActive: found.isActive,
    name: found.displayName ?? found.user.globalName ?? found.user.username,
  };
}

async function requireActiveMember(ctx: AppContext, id: string, serverId: string) {
  const member = await requireStaffMember(ctx, id, serverId);
  if (!member.isActive) throw new AppError("Сотрудника нет в действующем составе", "MEMBER_NOT_ACTIVE", 409);
  return member;
}

export const MEMBER_STATUS_LABELS = { ACTIVE: "Активен", SUSPENDED: "Отстранён", DISMISSED: "Уволен" } as const;
export type MemberStatusValue = keyof typeof MEMBER_STATUS_LABELS;

export async function memberStatus(ctx: AppContext, serverId: string, memberId: string) {
  const member = await ctx.prisma.serverMember.findFirst({ where: { id: memberId, serverId }, include: { user: true } });
  if (!member) return null;
  const [dismissed, deleted] = await Promise.all([dismissedIds(ctx, serverId), deletedIds(ctx, serverId)]);
  const status: MemberStatusValue = member.isActive ? "ACTIVE" : dismissed.has(memberId) ? "DISMISSED" : "SUSPENDED";
  return { status, deleted: deleted.has(memberId), name: member.displayName ?? member.user.username };
}

export async function changeMemberStatus(ctx: AppContext, serverId: string, memberId: string, status: MemberStatusValue) {
  const member = await ctx.prisma.serverMember.findUniqueOrThrow({ where: { id: memberId }, include: { user: true } });
  const dismissed = await dismissedIds(ctx, serverId);
  const current: MemberStatusValue = member.isActive ? "ACTIVE" : dismissed.has(memberId) ? "DISMISSED" : "SUSPENDED";
  const name = member.displayName ?? member.user.username;
  if (current === status) return { current, name };

  if (status === "ACTIVE") {
    await restoreMember(ctx, serverId, memberId);
  } else if (member.isActive) {
    await removeMember(ctx, serverId, memberId, status === "DISMISSED");
  } else {
    await ctx.prisma.$executeRaw`UPDATE "server_members" SET "is_dismissed" = ${status === "DISMISSED"} WHERE "id" = ${memberId}::uuid`;
  }
  return { current, name };
}

export async function undeleteMember(ctx: AppContext, serverId: string, memberId: string) {
  await ctx.prisma.$executeRaw`UPDATE "server_members" SET "deleted_at" = NULL WHERE "id" = ${memberId}::uuid AND "server_id" = ${serverId}::uuid`;
  syncInBackground(ctx, serverId);
}

async function memberNames(ctx: AppContext, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await ctx.prisma.serverMember.findMany({
    where: { id: { in: ids } },
    select: { id: true, displayName: true, user: { select: { username: true, globalName: true } } },
  });
  return new Map(rows.map((row) => [row.id, row.displayName ?? row.user.globalName ?? row.user.username]));
}

async function deletedIds(ctx: AppContext, serverId: string): Promise<Set<string>> {
  const rows = await ctx.prisma.$queryRaw<{ id: string }[]>`
    SELECT "id"::text AS "id" FROM "server_members" WHERE "server_id" = ${serverId}::uuid AND "deleted_at" IS NOT NULL`;
  return new Set(rows.map((row) => row.id));
}

async function dismissedIds(ctx: AppContext, serverId: string): Promise<Set<string>> {
  const rows = await ctx.prisma.$queryRaw<{ id: string }[]>`
    SELECT "id"::text AS "id" FROM "server_members" WHERE "server_id" = ${serverId}::uuid AND "is_dismissed" = true`;
  return new Set(rows.map((row) => row.id));
}

// Вывод из состава.
async function removeMember(ctx: AppContext, serverId: string, memberId: string, dismissed: boolean): Promise<number> {
  const affected = await ctx.prisma.caseAssignment.findMany({
    where: { memberId, activeFlag: true },
    select: { caseId: true },
  });

  const removedAt = new Date();

  await ctx.prisma.$transaction([
    ctx.prisma.positionMember.updateMany({
      where: { memberId, removedAt: null },
      data: { removedAt },
    }),
    ctx.prisma.caseAssignment.updateMany({
      where: { memberId, activeFlag: true },
      data: { activeFlag: null, unassignedAt: removedAt },
    }),
    ctx.prisma.serverMember.update({
      where: { id: memberId },
      data: { isActive: false, leftAt: removedAt },
    }),
    ctx.prisma.$executeRaw`UPDATE "server_members" SET "is_dismissed" = ${dismissed} WHERE "id" = ${memberId}::uuid`,
  ]);

  syncInBackground(ctx, serverId, affected.map((a) => a.caseId));

  return affected.length;
}

function syncInBackground(ctx: AppContext, serverId: string, caseIds: string[] = []) {
  void (async () => {
    await ctx.sync.staffChanged(serverId);
    for (const caseId of caseIds) await ctx.sync.publishCaseCard(caseId);
  })().catch((err: unknown) => {
    ctx.logger.warn({ serverId, err: err instanceof Error ? err.message : String(err) }, "Не удалось обновить доски состава в Discord");
  });
}

// Возвращение в состав.
async function restoreMember(ctx: AppContext, serverId: string, memberId: string) {
  const restored = await ctx.prisma.$transaction(async (tx) => {
    const before = await tx.serverMember.findUniqueOrThrow({
      where: { id: memberId },
      select: { leftAt: true },
    });

    const member = await tx.serverMember.update({
      where: { id: memberId },
      data: { isActive: true, leftAt: null },
      include: { user: true },
    });
    await tx.$executeRaw`UPDATE "server_members" SET "is_dismissed" = false, "deleted_at" = NULL WHERE "id" = ${memberId}::uuid`;

    if (before.leftAt) {
      await tx.positionMember.updateMany({
        where: { memberId, removedAt: before.leftAt, position: { deletedAt: null } },
        data: { removedAt: null },
      });
    }

    return member;
  });

  syncInBackground(ctx, serverId);
  return restored;
}
