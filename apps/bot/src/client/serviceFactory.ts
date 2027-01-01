import { isDiscordId, type Logger } from "@court/shared";
import {
  CaseStatusConflict,
  PrismaCaseCardRepository,
  PrismaRoleBindingRepository,
  applyClaimAccrual,
  assertCaseStatusUnchanged,
  cancelHearing,
  saveHearing,
  notifyOutbox,
  releaseAwaitingNotifications,
  type PrismaClient,
} from "@court/db";
import type { ApprovalMessenger } from "@court/notifications";
import { createAdapter } from "@court/parser";
import { ROLE_LABELS, can, canGrantRole, type AccessRole, type Scope } from "@court/core";
import { cancelOpenApprovalIn, grantAccessReplacingLeader, revokeAccess, seedServerDefaults, settleCancelledApproval } from "@court/db";
import type { StaffPositionView } from "@court/core";
import { isFinalDecision, supervisorRoleIds } from "@court/core";
import { requestApproval } from "../lib/approvals";
import type {
  AssignmentKind,
  CaseAdminService,
  NotificationSettingsService,
  ParserAdminService,
  ParserSectionView,
  ServerService,
  StaffService,
  StatusService,
} from "./services";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EVENT_BY_KIND: Record<AssignmentKind, string> = {
  PRESIDING_JUDGE: "JUDGE_ASSIGNED",
  PANEL_JUDGE: "COLLEGIAL_JUDGE_ASSIGNED",
  SECRETARY: "SECRETARY_ASSIGNED",
};

async function syncCollegial(
  tx: Pick<PrismaClient, "caseAssignment" | "case">,
  caseId: string,
): Promise<void> {
  const judges = await tx.caseAssignment.count({
    where: { caseId, role: "JUDGE", activeFlag: true },
  });

  await tx.case.update({ where: { id: caseId }, data: { isCollegial: judges > 1 } });
}

// Discord ID -> UUID пользователя.
async function resolveActorId(
  prisma: PrismaClient,
  discordUserId: string | null | undefined,
): Promise<string | null> {
  if (!discordUserId) return null;
  if (UUID_PATTERN.test(discordUserId)) return discordUserId;
  if (!isDiscordId(discordUserId)) return null;

  const user = await prisma.user.upsert({
    where: { discordUserId },
    update: {},
    create: { discordUserId, username: discordUserId },
    select: { id: true },
  });

  return user.id;
}

export function createStaffService(prisma: PrismaClient): StaffService {
  return {
    async listPositions(serverId): Promise<StaffPositionView[]> {
      const rows = await prisma.position.findMany({
        where: { serverId, deletedAt: null, isActive: true },
        orderBy: { sortOrder: "asc" },
        include: {
          members: {
            where: { removedAt: null, member: { isActive: true } },
            orderBy: { sortOrder: "asc" },
            include: { member: { include: { user: true } } },
          },
        },
      });

      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        sortOrder: row.sortOrder,
        displayOptions: (row.displayOptions ?? {}) as StaffPositionView["displayOptions"],
        members: row.members.map((pm) => ({
          memberId: pm.memberId,
          discordUserId: pm.member.user.discordUserId,
          displayName: pm.member.displayName ?? pm.member.user.globalName,
        })),
      }));
    },

    async createPosition(serverId, name, sortOrder) {
      const max = await prisma.position.aggregate({ where: { serverId }, _max: { sortOrder: true } });
      const row = await prisma.position.create({
        data: { serverId, name, sortOrder: sortOrder ?? (max._max.sortOrder ?? 0) + 10 },
      });
      return { id: row.id, name: row.name, sortOrder: row.sortOrder, displayOptions: {}, members: [] };
    },

    async renamePosition(positionId, name) {
      await prisma.position.update({ where: { id: positionId }, data: { name } });
    },

    async deletePosition(positionId) {
      await prisma.position.update({
        where: { id: positionId },
        data: { deletedAt: new Date(), isActive: false },
      });
    },

    async reorderPositions(serverId, orderedIds) {
      await prisma.$transaction(
        orderedIds.map((id, index) =>
          prisma.position.updateMany({ where: { id, serverId }, data: { sortOrder: (index + 1) * 10 } }),
        ),
      );
    },

    async addMember({ positionId, discordUserId, addedBy, forumUsername, username, displayName }) {
      const position = await prisma.position.findUniqueOrThrow({
        where: { id: positionId },
        select: { serverId: true },
      });

      const user = await prisma.user.upsert({
        where: { discordUserId },
        update: {
          ...(username ? { username } : {}),
          ...(displayName !== undefined ? { globalName: displayName } : {}),
        },
        create: {
          discordUserId,
          username: username ?? discordUserId,
          globalName: displayName ?? null,
        },
      });

      const previous = await prisma.serverMember.findUnique({
        where: { serverId_userId: { serverId: position.serverId, userId: user.id } },
        select: { isActive: true },
      });
      const member = await prisma.serverMember.upsert({
        where: { serverId_userId: { serverId: position.serverId, userId: user.id } },
        update: {
          isActive: true,
          leftAt: null,
          ...(previous && !previous.isActive ? { joinedAt: new Date() } : {}),
          ...(forumUsername ? { forumUsername } : {}),
        },
        create: {
          serverId: position.serverId,
          userId: user.id,
          forumUsername: forumUsername ?? null,
          displayName: displayName ?? username ?? null,
        },
      });

      const assignedById = await resolveActorId(prisma, addedBy);

      await prisma.positionMember.upsert({
        where: { positionId_memberId: { positionId, memberId: member.id } },
        update: { removedAt: null, assignedById },
        create: { positionId, memberId: member.id, assignedById },
      });
    },

    async removeMember(positionId, memberId) {
      await prisma.positionMember.updateMany({
        where: { positionId, memberId, removedAt: null },
        data: { removedAt: new Date() },
      });
    },
  };
}

export function createStatusService(prisma: PrismaClient): StatusService {
  return {
    async list(serverId) {
      const rows = await prisma.caseStatus.findMany({
        where: { serverId, isArchived: false },
        orderBy: { sortOrder: "asc" },
      });
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        color: r.color,
        isTerminal: r.isTerminal,
        requiresApproval: r.requiresApproval,
      }));
    },
  };
}

export function createServerService(prisma: PrismaClient): ServerService {
  const helpers = createAccessHelpers(prisma);

  return {
    grantRole: helpers.grantRole,
    revokeAccess: helpers.revokeAccess,
    listAccess: helpers.listAccess,

    async ensureRegistered(discordGuildId, name, ownerDiscordId) {
      const row = await prisma.server.upsert({
        where: { discordGuildId },
        update: {
          name,
          deletedAt: null,
          isActive: true,
          ...(ownerDiscordId ? { ownerDiscordId } : {}),
        },
        create: { discordGuildId, name, ownerDiscordId: ownerDiscordId ?? null },
      });

      await seedServerDefaults(prisma, row.id);

      return {
        id: row.id,
        discordGuildId: row.discordGuildId,
        defaultDeadlineHours: row.defaultDeadlineHours,
        allowAssignOutsideStaff: row.allowAssignOutsideStaff,
        channelMoveLock: row.channelMoveLock,
        lockedCategoryIds: row.lockedCategoryIds,
      };
    },

    async markLeft(discordGuildId) {
      await prisma.server.updateMany({
        where: { discordGuildId },
        data: { isActive: false, deletedAt: new Date() },
      });
    },

    async getByGuildId(discordGuildId) {
      const row = await prisma.server.findFirst({ where: { discordGuildId, deletedAt: null } });
      if (!row) return null;
      return {
        id: row.id,
        discordGuildId: row.discordGuildId,
        defaultDeadlineHours: row.defaultDeadlineHours,
        allowAssignOutsideStaff: row.allowAssignOutsideStaff,
        channelMoveLock: row.channelMoveLock,
        lockedCategoryIds: row.lockedCategoryIds,
      };
    },

    // Права.
    async isStaffMember(discordGuildId, discordUserId) {
      const found = await prisma.serverMember.findFirst({
        where: {
          isActive: true,
          server: { discordGuildId, deletedAt: null },
          user: { discordUserId },
        },
        select: { id: true },
      });
      return found !== null;
    },

    async resolveRole(discordGuildId, discordUserId, context) {
      if (context.isDeveloper) return "DEVELOPER";

      const permission = await prisma.permission.findFirst({
        where: { server: { discordGuildId, deletedAt: null }, user: { discordUserId } },
        select: { role: true },
      });

      return permission?.role ?? null;
    },

    async hasScope(discordGuildId, discordUserId, scope, context) {
      if (context.isDeveloper) return true;

      const permission = await prisma.permission.findFirst({
        where: { server: { discordGuildId, deletedAt: null }, user: { discordUserId } },
        select: { role: true, scopes: true },
      });

      if (permission) {
        return can(
          {
            role: permission.role,
            extraScopes: Array.isArray(permission.scopes) ? (permission.scopes as string[]) : [],
          },
          scope as Scope,
        );
      }

      return false;
    },

    async resolveAccess(discordGuildId, discordUser, context) {
      const server = await prisma.server.findFirstOrThrow({
        where: { discordGuildId, deletedAt: null },
        select: { id: true },
      });

      const user = await prisma.user.upsert({
        where: { discordUserId: discordUser.id },
        update: {
          username: discordUser.username,
          lastLoginAt: new Date(),
          isDeveloper: context.isDeveloper,
        },
        create: {
          discordUserId: discordUser.id,
          username: discordUser.username,
          isDeveloper: context.isDeveloper,
          lastLoginAt: new Date(),
        },
      });

      if (context.isDeveloper) return { serverId: server.id, role: "DEVELOPER" as const };

      const existing = await prisma.permission.findUnique({
        where: { serverId_userId: { serverId: server.id, userId: user.id } },
        select: { role: true },
      });
      if (existing) return { serverId: server.id, role: existing.role as AccessRole };

      return { serverId: server.id, role: null };
    },
  };
}

export function createAccessHelpers(prisma: PrismaClient) {
  const actorOf = async (serverId: string, actorRole: AccessRole, actorDiscordId: string) => {
    const actorUser = await prisma.user.findUnique({ where: { discordUserId: actorDiscordId }, select: { id: true } });
    if (actorRole === "DEVELOPER") return { grant: { role: actorRole, extraScopes: [] as string[] }, userId: actorUser?.id };
    const row = actorUser
      ? await prisma.permission.findUnique({ where: { serverId_userId: { serverId, userId: actorUser.id } }, select: { role: true, scopes: true } })
      : null;
    const grant = row
      ? { role: row.role as AccessRole, extraScopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : [] }
      : { role: actorRole, extraScopes: [] as string[] };
    return { grant, userId: actorUser?.id };
  };

  return {
    async grantRole(input: {
      discordGuildId: string;
      actorRole: AccessRole;
      actorUserId: string;
      targetDiscordUserId: string;
      targetUsername: string;
      role: AccessRole;
    }): Promise<{ granted: boolean; reason?: string }> {
      if (input.role === "LEADER" && !canGrantRole(input.actorRole, input.role)) {
        return { granted: false, reason: "Выдавать можно только роли ниже своей" };
      }

      const server = await prisma.server.findFirst({
        where: { discordGuildId: input.discordGuildId, deletedAt: null },
        select: { id: true },
      });
      if (!server) return { granted: false, reason: "Сервер не зарегистрирован" };
      const actor = await actorOf(server.id, input.actorRole, input.actorUserId);

      const user = await prisma.user.upsert({
        where: { discordUserId: input.targetDiscordUserId },
        update: { username: input.targetUsername },
        create: { discordUserId: input.targetDiscordUserId, username: input.targetUsername },
      });

      const { result, replaced } = await grantAccessReplacingLeader(prisma, {
        serverId: server.id,
        actor: actor.grant,
        actorUserId: actor.userId,
        targetUserId: user.id,
        role: input.role,
      });
      if (!result.ok) return { granted: false, reason: result.reason };

      for (const row of replaced) {
        await prisma.auditLog.create({
          data: {
            serverId: server.id,
            actorId: actor.userId ?? null,
            action: "PERMISSION_REVOKED",
            entity: "permission",
            entityId: row.userId,
            summary: `Лидер сменён через Discord: прежний лидер снят, лидером назначен ${input.targetUsername}`,
            before: { role: "LEADER", snapshot: [{ table: "permissions", rows: row.rows }] } as never,
            after: { removed: true, via: "discord", actor: input.actorUserId },
          },
        });
      }

      const target = await prisma.user.findUnique({ where: { id: user.id }, select: { username: true } });
      await prisma.auditLog.create({
        data: {
          serverId: server.id,
          actorId: actor.userId ?? null,
          action: "PERMISSION_GRANTED",
          entity: "permission",
          entityId: user.id,
          summary:
            `Выдан доступ «${ROLE_LABELS[input.role]}» пользователю ${target?.username ?? "без имени"}` +
            (result.before ? ` (было «${ROLE_LABELS[result.before.role as AccessRole]}»)` : ""),
          before: result.before ?? undefined,
          after: { ...result.after, via: "discord", actor: input.actorUserId },
        },
      });
      return { granted: true };
    },

    async revokeAccess(input: {
      discordGuildId: string;
      actorRole: AccessRole;
      actorUserId: string;
      targetDiscordUserId: string;
    }): Promise<{ revoked: boolean; role?: AccessRole; reason?: string }> {
      const server = await prisma.server.findFirst({ where: { discordGuildId: input.discordGuildId, deletedAt: null }, select: { id: true } });
      if (!server) return { revoked: false, reason: "Сервер не зарегистрирован" };
      const user = await prisma.user.findUnique({ where: { discordUserId: input.targetDiscordUserId }, select: { id: true } });
      if (!user) return { revoked: false, reason: "У пользователя нет выданного доступа" };
      const actor = await actorOf(server.id, input.actorRole, input.actorUserId);
      const result = await revokeAccess(prisma, { serverId: server.id, actor: actor.grant, actorUserId: actor.userId, targetUserId: user.id });
      if (!result.ok) return { revoked: false, reason: result.reason };
      if (result.changed) {
        const target = await prisma.user.findUnique({ where: { id: user.id }, select: { username: true } });
        await prisma.auditLog.create({
          data: {
            serverId: server.id,
            actorId: actor.userId ?? null,
            action: "PERMISSION_REVOKED",
            entity: "permission",
            entityId: user.id,
            summary: `Забран доступ${result.before ? ` «${ROLE_LABELS[result.before.role as AccessRole]}»` : ""} у ${target?.username ?? "пользователя"}`,
            before: result.before ?? undefined,
            after: { removed: true, via: "discord", actor: input.actorUserId },
          },
        });
      }
      return { revoked: true, role: result.before?.role };
    },

    async listAccess(discordGuildId: string) {
      const rows = await prisma.permission.findMany({
        where: { server: { discordGuildId } },
        include: { user: true },
      });

      return rows.map((row) => ({
        discordUserId: row.user.discordUserId,
        username: row.user.username,
        role: row.role as AccessRole,
      }));
    },
  };
}

// Обращения из Discord.
export function createCaseAdminService(
  prisma: PrismaClient,
  messenger: ApprovalMessenger,
  logger: Logger,
): CaseAdminService {
  const cards = new PrismaCaseCardRepository(prisma);
  const roles = new PrismaRoleBindingRepository(prisma);

  return {
    async findById(serverId, caseId) {
      const found = await prisma.case.findFirst({
        where: { id: caseId, serverId },
        select: { id: true },
      });
      return found ? cards.getCard(found.id) : null;
    },

    async search(serverId, query, limit) {
      const rows = await prisma.case.findMany({
        where: {
          serverId,
          archivedAt: null,
          listedAsCase: true,
          ...(query ? { title: { contains: query, mode: "insensitive" } } : {}),
        },
        orderBy: { lastActivityAt: "desc" },
        take: limit,
        select: {
          id: true,
          title: true,
          url: true,
          statusId: true,
          status: { select: { name: true } },
        },
      });

      return rows.map((row) => ({
        caseId: row.id,
        title: row.title,
        url: row.url,
        statusId: row.statusId,
        statusName: row.status?.name ?? null,
        roles: [],
      }));
    },

    // Ищем по обращениям, иначе дубли в SelectMenu.
    async listAssignedTo(serverId, discordUserId) {
      const rows = await prisma.case.findMany({
        where: {
          serverId,
          archivedAt: null,
          listedAsCase: true,
          OR: [{ status: null }, { status: { isTerminal: false } }],
          assignments: {
            some: {
              activeFlag: true,
              member: { serverId, isActive: true, user: { discordUserId } },
            },
          },
        },
        orderBy: { lastActivityAt: "desc" },
        take: 25,
        select: {
          id: true,
          title: true,
          url: true,
          statusId: true,
          status: { select: { name: true } },
          assignments: {
            where: {
              activeFlag: true,
              member: { serverId, isActive: true, user: { discordUserId } },
            },
            orderBy: { assignedAt: "asc" },
            select: { role: true },
          },
        },
      });

      return rows.map((row) => ({
        caseId: row.id,
        title: row.title,
        url: row.url,
        statusId: row.statusId,
        statusName: row.status?.name ?? null,
        roles: [...new Set(row.assignments.map((a) => a.role))],
      }));
    },

    async setCollegial(caseId, enabled) {
      await prisma.case.update({ where: { id: caseId }, data: { isCollegial: enabled } });
    },

    async updateHearing({ serverId, caseId, when, place, actorDiscordUserId }) {
      const row = await prisma.case.findFirst({
        where: { id: caseId, serverId },
        select: { title: true, url: true, hearingAt: true, hearingPlace: true },
      });
      if (!row) return { ok: false, reason: "Обращение не найдено." };

      const actor = actorDiscordUserId
        ? await prisma.user.findUnique({ where: { discordUserId: actorDiscordUserId }, select: { id: true } })
        : null;
      const notice = (suffix: string) => ({
        dedupeKey: `HEARING_SCHEDULED:${caseId}:${suffix}:${Date.now()}`,
        payload: { caseId, caseTitle: row.title, caseUrl: row.url },
      });
      const previous = { hearingAt: row.hearingAt, hearingPlace: row.hearingPlace ?? null };

      if (when === null) {
        const cancelled = await cancelHearing(prisma, { serverId, caseId, previous, actorUserId: actor?.id ?? null, notice: notice("cancelled") });
        return { ok: true, changed: cancelled.changed };
      }

      const timeChanged = when instanceof Date && row.hearingAt?.getTime() !== when.getTime();
      const placeChanged = place !== undefined && place !== row.hearingPlace;
      if (!timeChanged && !placeChanged) return { ok: true, changed: false };

      const hearingAt = timeChanged ? when! : row.hearingAt;
      const finalPlace = placeChanged ? place! : row.hearingPlace;
      if (!hearingAt) {
        await prisma.case.update({ where: { id: caseId }, data: { hearingPlace: finalPlace } });
        return { ok: true, changed: true };
      }
      if (!finalPlace) return { ok: false, reason: "Выберите место проведения заседания." };

      const result = await saveHearing(prisma, {
        serverId,
        caseId,
        previous,
        hearingAt,
        hearingPlace: finalPlace,
        actorUserId: actor?.id ?? null,
        notice: notice(String(hearingAt.getTime())),
      });
      if (!result.ok) return { ok: false, reason: result.message };
      return { ok: true, changed: true };
    },

    async getManageState(caseId) {
      const row = await prisma.case.findUnique({
        where: { id: caseId },
        select: { isCollegial: true, hearingAt: true, hearingPlace: true },
      });

      return row
        ? {
            isCollegial: row.isCollegial,
            hearingAt: row.hearingAt,
            hearingPlace: row.hearingPlace,
          }
        : null;
    },

    async isAssignedTo(caseId, discordUserId) {
      const found = await prisma.caseAssignment.findFirst({
        where: {
          caseId,
          activeFlag: true,
          member: { isActive: true, user: { discordUserId } },
        },
        select: { id: true },
      });
      return found !== null;
    },

    async findMemberByDiscordId(serverId, discordUserId) {
      const member = await prisma.serverMember.findFirst({
        where: { serverId, isActive: true, user: { discordUserId } },
        include: { user: true, positionMembers: { where: { removedAt: null }, select: { id: true } } },
      });

      if (!member) return null;
      return {
        memberId: member.id,
        discordUserId: member.user.discordUserId,
        displayName: member.displayName ?? member.user.globalName ?? member.user.username,
        inStaff: member.positionMembers.length > 0,
      };
    },

    async listCourtMembers(serverId) {
      const rows = await prisma.serverMember.findMany({
        where: {
          serverId,
          isActive: true,
          positionMembers: { some: { removedAt: null, position: { deletedAt: null, isActive: true } } },
        },
        select: {
          id: true,
          displayName: true,
          user: { select: { discordUserId: true, username: true, globalName: true } },
          positionMembers: {
            where: { removedAt: null, position: { deletedAt: null, isActive: true } },
            orderBy: { position: { sortOrder: "asc" } },
            select: { position: { select: { name: true } } },
          },
        },
      });

      return rows
        .map((row) => ({
          memberId: row.id,
          discordUserId: row.user.discordUserId,
          displayName: row.displayName ?? row.user.globalName ?? row.user.username,
          positions: [...new Set(row.positionMembers.map((pm) => pm.position.name))],
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName, "ru"));
    },

    async getRoster(serverId, caseId) {
      const row = await prisma.case.findFirst({
        where: { id: caseId, serverId },
        select: {
          assignments: {
            where: { activeFlag: true },
            orderBy: { assignedAt: "asc" },
            select: { memberId: true, role: true, isPresiding: true },
          },
        },
      });

      if (!row) return null;

      const judges = row.assignments.filter((a) => a.role === "JUDGE");
      const presiding = judges.find((a) => a.isPresiding) ?? judges[0];
      const panel = judges.filter((a) => a !== presiding);

      return {
        presidingMemberId: presiding?.memberId ?? null,
        panelMemberIds: [...new Set(panel.map((a) => a.memberId))],
        secretaryMemberId:
          row.assignments.find((a) => a.role === "SECRETARY")?.memberId ?? null,
      };
    },

    async assign({ serverId, caseId, memberId, role, actorUserId, replace }) {
      const actorId = await resolveActorId(prisma, actorUserId);

      const server = await prisma.server.findUniqueOrThrow({
        where: { id: serverId },
        select: { allowAssignOutsideStaff: true },
      });

      const member = await prisma.serverMember.findFirst({
        where: { id: memberId, serverId },
        include: { positionMembers: { where: { removedAt: null }, select: { id: true } }, user: true },
      });
      if (!member) return { assigned: false, reason: "Сотрудника нет в составе этого сервера" };

      if (member.positionMembers.length === 0 && !server.allowAssignOutsideStaff) {
        return {
          assigned: false,
          reason: "Пользователь не состоит в составе. Добавьте его: `/состав добавить`.",
        };
      }

      const caseRow = await prisma.case.findUniqueOrThrow({
        where: { id: caseId },
        select: {
          title: true,
          url: true,
          parserConfig: { select: { name: true, displayName: true } },
        },
      });

      // От гонки защищает уникальный индекс.
      const existing = await prisma.caseAssignment.findFirst({
        where: { caseId, memberId, role, activeFlag: true },
        select: { id: true },
      });
      if (existing) return { assigned: false, reason: "Этот сотрудник уже назначен" };

      const judgesBefore = await prisma.caseAssignment.count({
        where: { caseId, role: "JUDGE", activeFlag: true },
      });

      const kind: AssignmentKind =
        role === "SECRETARY"
          ? "SECRETARY"
          : judgesBefore === 0 || replace
            ? "PRESIDING_JUDGE"
            : "PANEL_JUDGE";

      await prisma.$transaction(async (tx) => {
        if (replace) {
          await tx.caseAssignment.updateMany({
            where: { caseId, role, activeFlag: true },
            data: { activeFlag: null, unassignedAt: new Date() },
          });
        }

        const assignment = await tx.caseAssignment.create({
          data: { caseId, memberId, role, assignedById: actorId },
          select: { id: true },
        });

        await tx.caseEvent.create({
          data: {
            serverId,
            caseId,
            type: "JUDGE_ASSIGNED",
            idempotencyKey: `assignment:${assignment.id}`,
            payload: { memberId, role, kind },
            actorUserId: actorId,
          },
        });

        await tx.notification.createMany({
          data: [
            {
              serverId,
              eventType: EVENT_BY_KIND[kind],
              dedupeKey: `${EVENT_BY_KIND[kind]}:${assignment.id}`,
              payload: {
                caseId,
                caseTitle: caseRow.title,
                caseUrl: caseRow.url,
                sectionName: caseRow.parserConfig
                  ? (caseRow.parserConfig.displayName ?? caseRow.parserConfig.name)
                  : null,
                assigneeDiscordId: member.user.discordUserId,
                actorDiscordId: actorUserId,
              },
              status: "PENDING",
            },
          ],
          skipDuplicates: true,
        });

        if (role === "JUDGE") await syncCollegial(tx, caseId);
      });

      notifyOutbox(prisma);

      return { assigned: true, kind };
    },

    async addPanelJudge({ serverId, caseId, memberId, actorUserId }) {
      const roster = await this.getRoster(serverId, caseId);
      if (!roster) return { assigned: false, reason: "Обращение не найдено" };

      if (!roster.presidingMemberId) {
        return {
          assigned: false,
          reason: "По обращению нет председательствующего судьи — коллегию собирать не из чего.",
        };
      }

      if (roster.presidingMemberId === memberId) {
        return {
          assigned: false,
          reason: "Этот судья уже ведёт обращение как председательствующий.",
        };
      }

      if (roster.panelMemberIds.includes(memberId)) {
        return { assigned: false, reason: "Этот судья уже в коллегии по обращению." };
      }

      return this.assign({
        serverId,
        caseId,
        memberId,
        role: "JUDGE",
        actorUserId,
        replace: false,
      });
    },

    async removePanelJudges({ serverId, caseId, actorUserId }) {
      const actorId = await resolveActorId(prisma, actorUserId);
      const roster = await this.getRoster(serverId, caseId);
      if (!roster || roster.panelMemberIds.length === 0) return { removed: 0 };

      return prisma.$transaction(async (tx) => {
        const result = await tx.caseAssignment.updateMany({
          where: { caseId, role: "JUDGE", memberId: { in: roster.panelMemberIds }, activeFlag: true },
          data: { activeFlag: null, unassignedAt: new Date() },
        });

        if (result.count > 0) {
          await tx.caseEvent.create({
            data: {
              serverId,
              caseId,
              type: "JUDGE_UNASSIGNED",
              idempotencyKey: `panel-cleared:${caseId}:${Date.now()}`,
              payload: { memberIds: roster.panelMemberIds },
              actorUserId: actorId,
            },
          });
        }

        await syncCollegial(tx, caseId);
        return { removed: result.count };
      });
    },

    async unassign({ serverId, caseId, memberId, actorUserId }) {
      const actorId = await resolveActorId(prisma, actorUserId);

      const result = await prisma.caseAssignment.updateMany({
        where: { caseId, memberId, activeFlag: true },
        data: { activeFlag: null, unassignedAt: new Date() },
      });

      if (result.count > 0) {
        await prisma.caseEvent.create({
          data: {
            serverId,
            caseId,
            type: "JUDGE_UNASSIGNED",
            idempotencyKey: `unassign:${caseId}:${memberId}:${Date.now()}`,
            payload: { memberId },
            actorUserId: actorId,
          },
        });

        await syncCollegial(prisma, caseId);
      }

      return { removed: result.count };
    },

    async setStatus({ serverId, caseId, statusId, actorUserId, actorRoleIds = [] }) {
      const actorId = await resolveActorId(prisma, actorUserId);

      const [current, status] = await Promise.all([
        prisma.case.findUniqueOrThrow({
          where: { id: caseId },
          select: { statusId: true, title: true, url: true, status: { select: { statKind: true } } },
        }),
        prisma.caseStatus.findFirstOrThrow({
          where: { id: statusId, serverId },
          select: { name: true, isTerminal: true, requiresApproval: true, statKind: true, pingRoleIds: true },
        }),
      ]);

      if (current.statusId === statusId) return { changed: false };

      const supervisors = await supervisorRoleIds(roles, serverId);
      const isSupervisor = actorRoleIds.some((id) => supervisors.includes(id));

      if (status.requiresApproval && !isSupervisor) {
        try {
          const { created } = await requestApproval(prisma, messenger, {
            serverId,
            caseId,
            statusId,
            requesterDiscordId: actorUserId,
          });

          return {
            changed: false,
            awaitingApproval: true,
            reason: created ? undefined : "Такая заявка уже отправлена и ждёт решения.",
          };
        } catch (err) {
          return {
            changed: false,
            awaitingApproval: true,
            reason: err instanceof Error ? err.message : "Не удалось создать заявку",
          };
        }
      }

      let withdrawn;
      try {
        withdrawn = await prisma.$transaction(async (tx) => {
          await assertCaseStatusUnchanged(tx, caseId, current.statusId);
          const cancelled = await cancelOpenApprovalIn(tx, caseId, actorId);
          await tx.case.update({
            where: { id: caseId },
            data: {
              statusId,
              statusChangedAt: new Date(),
              staleRemindedAt: null,
              remindersMutedUntil: null,
              remindersMutedAt: null,
              remindersMuteMinutes: null,
              remindersMutedById: null,
            },
          });

          await tx.caseEvent.create({
            data: {
              serverId,
              caseId,
              type: "STATUS_CHANGED",
              idempotencyKey: `status:${caseId}:${statusId}:${Date.now()}`,
              payload: { from: current.statusId, to: statusId },
              actorUserId: actorId,
            },
          });

          if (status.isTerminal) {
            await tx.deadline.updateMany({
              where: { caseId, state: { in: ["PENDING", "OVERDUE"] } },
              data: {
                state: "CANCELLED",
                cancelReason: "Обращение переведено в терминальный статус",
              },
            });
          }
          return cancelled;
        });
      } catch (err) {
        if (err instanceof CaseStatusConflict) {
          return { changed: false, reason: "Статус обращения только что изменили в другом месте. Откройте окно заново." };
        }
        throw err;
      }
      await settleCancelledApproval(messenger, withdrawn);

      await applyClaimAccrual(
        prisma,
        logger,
        {
          serverId,
          caseId,
          previous: current.status?.statKind ?? null,
          next: status.statKind,
          actorUserId: actorId,
        },
        "bot",
      );

      if (isFinalDecision(status)) {
        await messenger.announce(serverId, caseId, status.name);
      }

      const pingRoleIds = Array.isArray(status.pingRoleIds)
        ? status.pingRoleIds.filter((v): v is string => typeof v === "string")
        : [];
      await messenger.pingStatusRoles(caseId, pingRoleIds, status.name);

      return { changed: true };
    },
  };
}

export function createParserAdminService(
  prisma: PrismaClient,
  env: { retryBaseDelayMs: number; userAgent: string },
  logger: Logger,
): ParserAdminService {
  const include = {
    runs: { orderBy: { startedAt: "desc" as const }, take: 1 },
    _count: { select: { cases: true } },
  };

  type Row = Awaited<ReturnType<typeof prisma.parserConfig.findFirst<{ include: typeof include }>>>;

  const toView = (row: NonNullable<Row>): ParserSectionView => ({
    id: row.id,
    name: row.name,
    baseUrl: row.baseUrl,
    sectionUrl: row.sectionUrl,
    adapter: row.adapter,
    intervalSeconds: row.intervalSeconds,
    isEnabled: row.isEnabled,
    lastSuccessAt: row.lastSuccessAt,
    lastErrorAt: row.lastErrorAt,
    lastError: row.lastError,
    consecutiveFailures: row.consecutiveFailures,
    casesCount: row._count.cases,
    notifyChannelId: row.notifyChannelId,
    notifyMentions: Array.isArray(row.notifyMentions) ? (row.notifyMentions as string[]) : [],
    displayName: row.displayName ?? row.name,
    lastRun: row.runs[0]
      ? {
          status: row.runs[0].status,
          startedAt: row.runs[0].startedAt,
          topicsFound: row.runs[0].topicsFound,
          topicsNew: row.runs[0].topicsNew,
          messagesNew: row.runs[0].messagesNew,
        }
      : null,
  });

  return {
    async list(serverId) {
      const rows = await prisma.parserConfig.findMany({
        where: { serverId },
        orderBy: { name: "asc" },
        include,
      });
      return rows.map(toView);
    },

    async resolve(serverId, idOrName) {
      if (idOrName) {
        // Строку в uuid не подставлять (22P02).
        const looksLikeId = UUID_PATTERN.test(idOrName);

        const row = await prisma.parserConfig.findFirst({
          where: looksLikeId
            ? { serverId, id: idOrName }
            : { serverId, name: { equals: idOrName, mode: "insensitive" } },
          include,
        });
        return row ? toView(row) : null;
      }

      const rows = await prisma.parserConfig.findMany({ where: { serverId }, include, take: 2 });
      return rows.length === 1 ? toView(rows[0]!) : null;
    },

    async add({ serverId, name, sectionUrl }) {
      let parsed: URL;
      try {
        parsed = new URL(sectionUrl);
      } catch {
        return { ok: false, reason: "Некорректный адрес раздела" };
      }

      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { ok: false, reason: "Поддерживаются только http и https" };
      }

      const clash = await prisma.parserConfig.findFirst({
        where: { serverId, OR: [{ name }, { sectionUrl: parsed.toString() }] },
        select: { name: true, sectionUrl: true },
      });

      if (clash) {
        return {
          ok: false,
          reason:
            clash.sectionUrl === parsed.toString()
              ? `Этот раздел уже добавлен под названием «${clash.name}»`
              : `Раздел с названием «${name}» уже существует`,
        };
      }

      const row = await prisma.parserConfig.create({
        data: {
          serverId,
          name,
          adapter: "xenforo-html",
          baseUrl: `${parsed.protocol}//${parsed.host}`,
          sectionUrl: parsed.toString(),
          isEnabled: false,
        },
        include,
      });

      return { ok: true, section: toView(row) };
    },

    async setSectionUrl(sectionId, url) {
      const parsed = new URL(url);
      await prisma.parserConfig.update({
        where: { id: sectionId },
        data: {
          sectionUrl: parsed.toString(),
          baseUrl: `${parsed.protocol}//${parsed.host}`,
          consecutiveFailures: 0,
          lastError: null,
        },
      });
    },

    async setNotification(sectionId, patch) {
      await prisma.parserConfig.update({
        where: { id: sectionId },
        data: {
          ...(patch.channelId !== undefined ? { notifyChannelId: patch.channelId } : {}),
          ...(patch.mentions !== undefined ? { notifyMentions: patch.mentions } : {}),
          ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        },
      });
    },

    async setInterval(sectionId, seconds) {
      await prisma.parserConfig.update({
        where: { id: sectionId },
        data: { intervalSeconds: seconds },
      });
    },

    async setEnabled(sectionId, isEnabled) {
      await prisma.parserConfig.update({
        where: { id: sectionId },
        data: isEnabled ? { isEnabled, consecutiveFailures: 0, lastError: null } : { isEnabled },
      });
    },

    async remove(sectionId) {
      const config = await prisma.parserConfig.findUnique({
        where: { id: sectionId },
        include: { _count: { select: { cases: true } } },
      });
      if (!config) return { deletedCases: 0 };

      await prisma.parserConfig.delete({ where: { id: sectionId } });
      return { deletedCases: config._count.cases };
    },

    async testConnection(sectionId) {
      const config = await prisma.parserConfig.findUnique({ where: { id: sectionId } });
      if (!config) {
        return { ok: false, message: "Раздел не найден", threadsDetected: 0, durationMs: 0 };
      }

      const adapter = createAdapter({
        adapter: config.adapter,
        baseUrl: config.baseUrl,
        selectors: (config.selectors ?? {}) as Record<string, string>,
        maxPages: 1,
        logger,
        http: {
          timeoutMs: config.requestTimeoutMs,
          maxRetries: 1,
          retryBaseDelayMs: env.retryBaseDelayMs,
          userAgent: config.userAgent ?? env.userAgent,
          minRequestIntervalMs: 0,
          logger,
        },
      });

      const result = await adapter.testConnection(config.sectionUrl);
      return {
        ok: result.ok,
        message: result.message,
        threadsDetected: result.threadsDetected,
        durationMs: result.durationMs,
      };
    },

    // Ручной запуск через воркер.
    async requestRun(sectionId, actorUserId) {
      const config = await prisma.parserConfig.findUnique({ where: { id: sectionId } });
      if (!config) return { ok: false, reason: "Раздел не найден" };

      await prisma.parserRun.create({
        data: {
          parserConfigId: config.id,
          status: "QUEUED",
          isManual: true,
          triggeredById: await resolveActorId(prisma, actorUserId),
        },
      });

      return { ok: true };
    },
  };
}

export function createNotificationSettingsService(prisma: PrismaClient): NotificationSettingsService {
  return {
    async list(serverId) {
      const rows = await prisma.notificationSetting.findMany({
        where: { serverId },
        orderBy: { eventType: "asc" },
      });

      return rows.map((row) => ({
        eventType: row.eventType,
        channelId: row.channelId,
        isEnabled: row.isEnabled,
        mentions: Array.isArray(row.mentions) ? (row.mentions as string[]) : [],
      }));
    },

    async setChannel(serverId, eventType, channelId) {
      await prisma.notificationSetting.upsert({
        where: { serverId_eventType: { serverId, eventType } },
        update: { channelId },
        create: { serverId, eventType, channelId, isEnabled: true },
      });
      await releaseAwaitingNotifications(prisma, serverId, [eventType]);
    },

    async setEnabled(serverId, eventType, isEnabled) {
      await prisma.notificationSetting.upsert({
        where: { serverId_eventType: { serverId, eventType } },
        update: { isEnabled },
        create: { serverId, eventType, isEnabled },
      });
      await releaseAwaitingNotifications(prisma, serverId, [eventType]);
    },

    async setChannelForAll(serverId, channelId) {
      const result = await prisma.notificationSetting.updateMany({
        where: { serverId },
        data: { channelId },
      });
      await releaseAwaitingNotifications(prisma, serverId);
      return result.count;
    },
  };
}
