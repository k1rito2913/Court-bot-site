import { botCore, botDb, botDiscord, botLogger, botPrisma } from "@/lib/bot/runtime";
import type { Viewer } from "@/lib/access";
import { botAudit } from "@/lib/audit";
import { caseAccess } from "@/lib/case-access";
import { ACTIVE_SERVER, environmentTag } from "@/lib/environments";
import { avatarRef } from "@/lib/avatars";
import { planHearingParties } from "@/lib/hearing-parties";
import { prisma as sitePrisma } from "@/lib/prisma";
import type { Prisma } from "@court/db/client";

const memberName = (m: { displayName: string | null; user: { globalName: string | null; username: string } }) =>
  m.displayName || m.user.globalName || m.user.username;

const listSelect = {
  id: true,
  serverId: true,
  title: true,
  url: true,
  authorExternalName: true,
  discoveredAt: true,
  lastActivityAt: true,
  statusId: true,
  isOverdue: true,
  isCollegial: true,
  hearingAt: true,
  hearingPlace: true,
  hearingIsOpen: true,
  status: { select: { id: true, name: true, color: true, isTerminal: true, requiresApproval: true } },
  assignments: {
    where: { activeFlag: true },
    orderBy: { assignedAt: "asc" },
    select: {
      role: true,
      isPresiding: true,
      member: { select: { id: true, userId: true, displayName: true, user: { select: { globalName: true, username: true, discordUserId: true } } } },
    },
  },
  approvals: { where: { state: "PENDING" }, select: { id: true, status: { select: { name: true } } } },
} satisfies Prisma.CaseSelect;

type EnvTag = (serverId: string) => { id: string; label: string } | null;

type CaseRow = Prisma.CaseGetPayload<{ select: typeof listSelect }>;

function toView(viewer: Viewer, row: CaseRow, envTag: EnvTag) {
  const core = botCore();
  const assignments = row.assignments.map((a) => ({
    role: a.role,
    isPresiding: a.isPresiding,
    memberId: a.member.id,
    userId: a.member.userId,
    name: memberName(a.member),
  }));
  const assigned = assignments.some((a: { userId: string }) => a.userId === viewer.userId);
  return {
    id: row.id,
    serverId: row.serverId as string,
    environment: envTag(row.serverId),
    title: row.title,
    url: row.url,
    author: row.authorExternalName,
    discoveredAt: row.discoveredAt,
    lastActivityAt: row.lastActivityAt,
    status: row.status,
    isOverdue: row.isOverdue,
    isCollegial: row.isCollegial,
    hearingAt: row.hearingAt,
    hearingPlace: row.hearingPlace,
    hearingIsOpen: row.hearingIsOpen !== false,
    hearingPlaceLabel: core.hearingPlaceLabel(row.hearingPlace),
    hearingPlaceGenitive: core.hearingPlaceGenitive(row.hearingPlace) ?? core.hearingPlaceLabel(row.hearingPlace),
    assignments,
    assigned,
    canManage: assigned || viewer.canManageCases,
    pendingApproval: row.approvals?.[0] ? { id: row.approvals[0].id, statusName: row.approvals[0].status.name } : null,
  };
}

export type CaseView = ReturnType<typeof toView>;

// Обращения.
export async function listCases(
  viewer: Viewer,
  opts: { scope?: string; q?: string; statusId?: string; hearings?: boolean; skip?: number; take?: number },
) {
  const where: Record<string, unknown> = { server: ACTIVE_SERVER, archivedAt: null, listedAsCase: true };
  if (opts.q) where.title = { contains: opts.q, mode: "insensitive" };
  const prisma = botPrisma();
  if (opts.statusId) {
    const status = await prisma.caseStatus.findUnique({ where: { id: opts.statusId }, select: { name: true } });
    where.status = { name: status?.name ?? "" };
  }
  if (opts.hearings) where.hearingAt = { not: null };
  if (opts.scope !== "all") {
    where.assignments = { some: { activeFlag: true, member: { isActive: true, userId: viewer.userId } } };
  }
  const [rows, total] = await Promise.all([
    prisma.case.findMany({
      where,
      orderBy: opts.hearings ? [{ hearingAt: "asc" }] : [{ lastActivityAt: { sort: "desc", nulls: "last" } }, { discoveredAt: "desc" }],
      skip: opts.skip ?? 0,
      take: opts.take ?? 25,
      select: listSelect,
    }),
    prisma.case.count({ where }),
  ]);
  const envTag = await environmentTag();
  return { cases: rows.map((row) => toView(viewer, row, envTag)) as CaseView[], total };
}

export async function getCase(viewer: Viewer, caseId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(caseId)) return null;
  const row = await botPrisma().case.findFirst({
    where: { id: caseId, server: ACTIVE_SERVER, listedAsCase: true },
    select: { ...listSelect, participants: { orderBy: { createdAt: "asc" }, select: { id: true, externalName: true, side: true } } },
  });
  if (!row) return null;
  return { ...toView(viewer, row, await environmentTag()), participants: row.participants as { id: string; externalName: string; side: string }[] };
}

type StatusOption = { id: string; name: string; color: string; isTerminal: boolean; requiresApproval: boolean };
const statusSelect = { id: true, name: true, color: true, isTerminal: true, requiresApproval: true };

export async function listStatuses(serverId: string) {
  return botPrisma().caseStatus.findMany({
    where: { serverId, isArchived: false },
    orderBy: { sortOrder: "asc" },
    select: statusSelect,
  }) as Promise<StatusOption[]>;
}

export async function listStatusFilters() {
  const rows = (await botPrisma().caseStatus.findMany({
    where: { isArchived: false, server: ACTIVE_SERVER },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: statusSelect,
  })) as StatusOption[];
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.name) ? false : (seen.add(row.name), true)));
}

export async function caseBrief(caseId?: string | null) {
  if (!caseId) return null;
  if (!/^[0-9a-f-]{36}$/i.test(caseId)) return null;
  return botPrisma().case.findFirst({ where: { id: caseId, server: ACTIVE_SERVER, listedAsCase: true }, select: { id: true, title: true, url: true } }) as Promise<{
    id: string;
    title: string;
    url: string;
  } | null>;
}

async function canManageCase(viewer: Viewer, caseId: string) {
  return (await caseAccess(viewer, caseId)).canManage;
}

type Result = { status: number; body: Record<string, unknown> };

export async function changeCaseStatus(viewer: Viewer, caseId: string, statusId: string): Promise<Result> {
  const prisma = botPrisma();
  const current = await prisma.case.findFirst({
    where: { id: caseId, server: ACTIVE_SERVER },
    select: { id: true, serverId: true, statusId: true, title: true, status: { select: { name: true, statKind: true } } },
  });
  if (!current) return { status: 404, body: { error: "Обращение не найдено" } };
  const serverId: string = current.serverId;
  const status = await prisma.caseStatus.findFirst({
    where: { id: statusId, serverId, isArchived: false },
    select: { id: true, name: true, isTerminal: true, requiresApproval: true, statKind: true, pingRoleIds: true },
  });
  if (!status) return { status: 400, body: { error: "Статус не найден" } };
  if (!(await canManageCase(viewer, caseId))) {
    return { status: 403, body: { error: "Статус меняет судья, назначенный на обращение, председательствующий или руководство" } };
  }
  if (current.statusId === statusId) return { status: 200, body: { ok: true, changed: false } };

  const { messenger, sync } = botDiscord();
  const db = botDb();

  if (status.requiresApproval && !viewer.canDecideApprovals) {
    try {
      const { created } = await db.requestApprovalByDiscordId({ prisma, messenger }, {
        serverId,
        caseId,
        statusId,
        requesterDiscordId: viewer.discordUserId,
      });
      await botAudit(viewer, {
        action: "CASE_STATUS_APPROVAL_REQUESTED",
        entity: "case",
        entityId: caseId,
        summary: `Запрошено подтверждение статуса «${status.name}» по обращению «${current.title}» (сайт)`,
      });
      return {
        status: 202,
        body: { ok: true, changed: false, awaitingApproval: true, message: created ? "Заявка отправлена ПВС/ЗПВС" : "Такая заявка уже ждёт решения" },
      };
    } catch (error) {
      return { status: 409, body: { error: error instanceof Error ? error.message : "Не удалось создать заявку" } };
    }
  }

  await db.cancelOpenApproval({ prisma, messenger }, caseId, viewer.userId);

  try {
    await prisma.$transaction(async (tx) => {
      await botDb().assertCaseStatusUnchanged(tx, caseId, current.statusId ?? null);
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
          idempotencyKey: `site-status:${caseId}:${statusId}:${Date.now()}`,
          payload: { from: current.statusId, to: statusId, origin: "site" },
          actorUserId: viewer.userId,
        },
      });
      if (status.isTerminal) {
        await tx.deadline.updateMany({
          where: { caseId, state: { in: ["PENDING", "OVERDUE"] } },
          data: { state: "CANCELLED", cancelReason: "Обращение переведено в терминальный статус" },
        });
      }
    });
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "CASE_STATUS_CONFLICT") {
      return { status: 409, body: { error: (error as Error).message } };
    }
    throw error;
  }

  await sync.caseChanged(caseId);
  try {
    await botDb().applyClaimAccrual(
      prisma,
      botLogger(),
      { serverId, caseId, previous: current.status?.statKind ?? null, next: status.statKind, actorUserId: viewer.userId },
      "panel",
    );
  } catch (error) {
    botLogger().warn({ err: error instanceof Error ? error.message : String(error) }, "Начисление за иск не выполнено");
  }
  if (botCore().isFinalDecision(status)) await messenger.announce(serverId, caseId, status.name);
  const pingRoleIds = Array.isArray(status.pingRoleIds) ? status.pingRoleIds.filter((v: unknown): v is string => typeof v === "string") : [];
  await messenger.pingStatusRoles(caseId, pingRoleIds, status.name);

  await botAudit(viewer, {
    action: "CASE_STATUS_CHANGED",
    entity: "case",
    entityId: caseId,
    summary: `Статус обращения «${current.title}» изменён${current.status?.name ? ` с «${current.status.name}»` : ""} на «${status.name}» (сайт)`,
    before: { statusId: current.statusId },
    after: { statusId },
  });
  return { status: 200, body: { ok: true, changed: true } };
}

type ParticipantsTx = Pick<Prisma.TransactionClient, "caseParticipant">;

// Стороны заседания.
export async function syncHearingParties(caseId: string): Promise<boolean> {
  return botPrisma().$transaction(async (tx: ParticipantsTx) => syncHearingPartiesIn(tx, caseId));
}

async function syncHearingPartiesIn(tx: ParticipantsTx, caseId: string): Promise<boolean> {
  const siteParties = await sitePrisma.caseParty.findMany({
    where: { caseId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, role: true, name: true, discordUserId: true },
  });
  const existing = await tx.caseParticipant.findMany({
    where: { caseId },
    select: { id: true, side: true, externalName: true, externalId: true, discordUserId: true },
  });
  const plan = planHearingParties(siteParties, existing);
  if (plan.remove.length) await tx.caseParticipant.deleteMany({ where: { caseId, id: { in: plan.remove } } });
  for (const change of plan.update) await tx.caseParticipant.update({ where: { id: change.id }, data: change.data });
  if (plan.create.length) await tx.caseParticipant.createMany({ data: plan.create.map((row) => ({ caseId, ...row })), skipDuplicates: true });
  return plan.create.length + plan.update.length + plan.remove.length > 0;
}

export function hearingRules() {
  const core = botCore();
  return { minLeadHours: core.HEARING_MIN_LEAD_HOURS, minGapMinutes: core.HEARING_MIN_GAP_MINUTES };
}

export async function updateCaseHearing(
  viewer: Viewer,
  caseId: string,
  when: Date | null,
  place?: string | null,
  isOpen?: boolean,
): Promise<Result> {
  const prisma = botPrisma();
  const db = botDb();
  const row = await prisma.case.findFirst({
    where: { id: caseId, server: ACTIVE_SERVER },
    select: { serverId: true, title: true, url: true, hearingAt: true, hearingPlace: true, hearingIsOpen: true },
  });
  if (!row) return { status: 404, body: { error: "Обращение не найдено" } };
  const serverId: string = row.serverId;
  if (!(await canManageCase(viewer, caseId))) {
    return { status: 403, body: { error: "Заседание назначает судья, назначенный на обращение, председательствующий или руководство" } };
  }
  if (place && !botCore().HEARING_PLACES.some((p) => p.value === place)) return { status: 400, body: { error: "Неизвестное место заседания" } };

  const notice = (suffix: string) => ({
    dedupeKey: `HEARING_SCHEDULED:${caseId}:${suffix}:${Date.now()}`,
    payload: { caseId, caseTitle: row.title, caseUrl: row.url },
  });
  const previous = { hearingAt: row.hearingAt, hearingPlace: row.hearingPlace ?? null };

  if (when === null) {
    const cancelled = await db.cancelHearing(prisma, { serverId, caseId, previous, actorUserId: viewer.userId, notice: notice("cancelled") });
    if (!cancelled.changed) return { status: 200, body: { ok: true, changed: false } };
    await botDiscord().sync.caseChanged(caseId);
    await botAudit(viewer, { action: "CASE_HEARING_CANCELLED", entity: "case", entityId: caseId, summary: `Отменено заседание по обращению «${row.title}» (сайт)` });
    return { status: 200, body: { ok: true, changed: true } };
  }

  const timeChanged = row.hearingAt?.getTime() !== when.getTime();
  const placeChanged = place !== undefined && place !== null && place !== row.hearingPlace;
  const openChanged = isOpen !== undefined && isOpen !== (row.hearingIsOpen !== false);
  const hearingChanged = timeChanged || placeChanged || openChanged;
  const finalPlace = placeChanged ? place! : row.hearingPlace;
  if (hearingChanged && !finalPlace) return { status: 400, body: { error: "Выберите место проведения заседания." } };

  let partiesChanged = false;
  if (hearingChanged) {
    const result = await db.saveHearing(prisma, {
      serverId,
      caseId,
      previous,
      hearingAt: when,
      hearingPlace: finalPlace!,
      extra: openChanged ? { hearingIsOpen: isOpen } : {},
      actorUserId: viewer.userId,
      notice: notice(String(when.getTime())),
      within: async (tx) => {
        partiesChanged = await syncHearingPartiesIn(tx, caseId);
      },
    });
    if (!result.ok) return { status: 409, body: { error: result.message, reason: result.reason } };
  } else {
    partiesChanged = await prisma.$transaction(async (tx) => {
      const changed = await syncHearingPartiesIn(tx, caseId);
      if (changed) {
        const parties = notice(`parties-${when.getTime()}`);
        await tx.notification.createMany({
          data: [{ serverId, eventType: "HEARING_SCHEDULED", dedupeKey: parties.dedupeKey, payload: parties.payload, status: "PENDING" }],
          skipDuplicates: true,
        });
      }
      return changed;
    });
    if (!partiesChanged) return { status: 200, body: { ok: true, changed: false } };
    db.notifyOutbox(prisma);
  }
  await botDiscord().sync.caseChanged(caseId);
  if (!hearingChanged) {
    await botAudit(viewer, {
      action: "CASE_HEARING_PARTIES_UPDATED",
      entity: "case",
      entityId: caseId,
      summary: `Обновлены стороны заседания по обращению «${row.title}» (сайт)`,
    });
    return { status: 200, body: { ok: true, changed: true, partiesChanged: true } };
  }
  await botAudit(viewer, {
    action: "CASE_HEARING_SCHEDULED",
    entity: "case",
    entityId: caseId,
    summary: `Назначено заседание по обращению «${row.title}» на ${botCore().formatHearingMoment(when)} (сайт)`,
    before: { hearingAt: row.hearingAt, hearingPlace: row.hearingPlace, hearingIsOpen: row.hearingIsOpen },
    after: { hearingAt: when, hearingPlace: finalPlace, hearingIsOpen: openChanged ? isOpen : row.hearingIsOpen },
  });
  return { status: 200, body: { ok: true, changed: true, partiesChanged } };
}

// Состав суда.
export async function listRoster(viewer: Viewer) {
  const serverIds = viewer.courtServerIds.length ? viewer.courtServerIds : [viewer.serverId];
  const all = await botPrisma().serverMember.findMany({
    where: { serverId: { in: serverIds }, isActive: true },
    select: {
      id: true,
      serverId: true,
      userId: true,
      displayName: true,
      user: { select: { globalName: true, username: true, avatarUrl: true, discordUserId: true } },
      positionMembers: { where: { removedAt: null, position: { deletedAt: null } }, select: { position: { select: { name: true, sortOrder: true } } } },
    },
  });
  type Row = (typeof all)[number];
  const rank = (row: Row) => serverIds.indexOf(row.serverId);
  const byUser = new Map<string, Row>();
  for (const row of [...all].sort((a, b) => rank(a) - rank(b))) {
    const seen = byUser.get(row.userId);
    if (!seen) byUser.set(row.userId, { ...row, positionMembers: [...row.positionMembers] });
    else seen.positionMembers.push(...row.positionMembers.filter((pm) => !seen.positionMembers.some((own) => own.position.name === pm.position.name)));
  }
  const rows = [...byUser.values()];
  return rows.map((m) => ({
    memberId: m.id,
    userId: m.userId,
    name: memberName(m),
    avatarUrl: avatarRef(m.user),
    positions: m.positionMembers.map((pm) => pm.position.name),
    sort: Math.min(999, ...m.positionMembers.map((pm) => pm.position.sortOrder)),
  }));
}
