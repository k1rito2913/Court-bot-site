import { AppError } from "@court/shared";
import type { PrismaClient } from "./generated/client";
import type { StatusTransition } from "./claim-accrual";
import { lockCaseStatus } from "./case-status-lock";

export interface ApprovalCard {
  approvalId: string;
  caseId?: string;
  caseTitle: string;
  caseUrl: string;
  statusName: string;
  requestedByDiscordId: string;
  decision: { approved: boolean; deciderDiscordId: string; decidedAt: Date } | null;
  cancelled?: boolean;
}

export interface ApprovalMessengerPort {
  requestDecision(serverId: string, card: ApprovalCard): Promise<{ channelId: string; messageId: string } | null>;
  settle(location: { channelId: string | null; messageId: string | null; serverId?: string }, card: ApprovalCard): Promise<void>;
  announce(serverId: string, caseId: string, statusName: string): Promise<void>;
}

export interface CaseSyncPort {
  caseChanged(caseId: string): Promise<void>;
}

type Db = PrismaClient;

const CLEAR_MUTE = {
  remindersMutedUntil: null,
  remindersMutedAt: null,
  remindersMuteMinutes: null,
  remindersMutedById: null,
} as const;

export async function userIdByDiscordId(prisma: Db, discordUserId: string): Promise<string> {
  const user = await prisma.user.upsert({
    where: { discordUserId },
    update: {},
    create: { discordUserId, username: discordUserId },
    select: { id: true },
  });
  return user.id;
}

export async function requestApprovalByDiscordId(
  deps: { prisma: Db; messenger: ApprovalMessengerPort },
  input: { serverId: string; caseId: string; statusId: string; requesterDiscordId: string },
): Promise<{ id: string; created: boolean }> {
  const requestedByUserId = await userIdByDiscordId(deps.prisma, input.requesterDiscordId);
  return requestApprovalDecision(deps, {
    serverId: input.serverId,
    caseId: input.caseId,
    statusId: input.statusId,
    requestedByUserId,
  });
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } } } | null;
  return e?.code === "P2002" || e?.meta?.driverAdapterError?.cause?.originalCode === "23505";
}

async function existingOpenApproval(prisma: Db, caseId: string, statusId: string): Promise<{ id: string; created: false } | null> {
  const open = await prisma.statusApproval.findFirst({
    where: { caseId, state: "PENDING" },
    select: { id: true, statusId: true },
  });
  if (!open) return null;
  if (open.statusId === statusId) return { id: open.id, created: false };
  throw new AppError(
    "По этому обращению уже есть заявка на другое решение. Дождитесь ответа или отзовите её.",
    "APPROVAL_PENDING",
    409,
  );
}

// Заявка на решение.
export async function requestApprovalDecision(
  deps: { prisma: Db; messenger: ApprovalMessengerPort },
  input: { serverId: string; caseId: string; statusId: string; requestedByUserId: string },
): Promise<{ id: string; created: boolean }> {
  const { prisma } = deps;
  const open = await existingOpenApproval(prisma, input.caseId, input.statusId);
  if (open) return open;

  const [caseRow, status, requester] = await Promise.all([
    prisma.case.findUniqueOrThrow({ where: { id: input.caseId }, select: { title: true, url: true } }),
    prisma.caseStatus.findUniqueOrThrow({ where: { id: input.statusId }, select: { name: true } }),
    prisma.user.findUniqueOrThrow({ where: { id: input.requestedByUserId }, select: { discordUserId: true } }),
  ]);

  let approval: { id: string };
  try {
    approval = await prisma.statusApproval.create({
      data: { serverId: input.serverId, caseId: input.caseId, statusId: input.statusId, requestedById: input.requestedByUserId },
      select: { id: true },
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const raced = await existingOpenApproval(prisma, input.caseId, input.statusId);
    if (raced) return raced;
    throw err;
  }

  const location = await deps.messenger.requestDecision(input.serverId, {
    approvalId: approval.id,
    caseId: input.caseId,
    caseTitle: caseRow.title,
    caseUrl: caseRow.url,
    statusName: status.name,
    requestedByDiscordId: requester.discordUserId,
    decision: null,
  });

  if (location) {
    await prisma.statusApproval.update({ where: { id: approval.id }, data: location });
  }

  return { id: approval.id, created: true };
}

export type ApprovalDecisionResult =
  | { ok: true; statusName: string }
  | { ok: false; code: "NOT_FOUND" | "SETTLED"; reason: string };

// Решение по заявке.
export async function decideApproval(
  deps: {
    prisma: Db;
    messenger: ApprovalMessengerPort;
    sync: CaseSyncPort;
    accrue?: (transition: StatusTransition) => Promise<unknown>;
  },
  input: { approvalId: string; approved: boolean; deciderUserId: string },
): Promise<ApprovalDecisionResult> {
  const { prisma } = deps;
  const approval = await prisma.statusApproval.findUnique({
    where: { id: input.approvalId },
    include: {
      status: { select: { id: true, name: true, isTerminal: true, statKind: true } },
      case: { select: { id: true, title: true, url: true, status: { select: { statKind: true } } } },
      requestedBy: { select: { discordUserId: true } },
    },
  });
  if (!approval) return { ok: false, code: "NOT_FOUND", reason: "Заявка не найдена" };
  if (approval.state !== "PENDING") return { ok: false, code: "SETTLED", reason: "Заявка уже закрыта" };

  const decider = await prisma.user.findUniqueOrThrow({ where: { id: input.deciderUserId }, select: { discordUserId: true } });
  const now = new Date();
  let previousStatKind = approval.case.status?.statKind ?? null;

  const claimed = await prisma.$transaction(async (tx) => {
    const locked = await lockCaseStatus(tx, approval.caseId);
    const result = await tx.statusApproval.updateMany({
      where: { id: approval.id, state: "PENDING" },
      data: { state: input.approved ? "APPROVED" : "REJECTED", decidedById: input.deciderUserId, decidedAt: now },
    });
    if (result.count === 0) return false;
    if (!input.approved) return true;

    previousStatKind = locked ? locked.statKind : previousStatKind;

    await tx.case.update({
      where: { id: approval.caseId },
      data: {
        statusId: approval.statusId,
        statusChangedAt: now,
        staleRemindedAt: null,
        ...CLEAR_MUTE,
      },
    });

    if (approval.status.isTerminal) {
      await tx.deadline.updateMany({
        where: { caseId: approval.caseId, state: { in: ["PENDING", "OVERDUE"] } },
        data: { state: "CANCELLED", cancelReason: "Принято окончательное решение" },
      });
    }

    await tx.caseEvent.create({
      data: {
        serverId: approval.serverId,
        caseId: approval.caseId,
        type: "STATUS_CHANGED",
        idempotencyKey: `approval:${approval.id}`,
        payload: { to: approval.statusId, approvalId: approval.id },
        actorUserId: input.deciderUserId,
      },
    });
    return true;
  });
  if (!claimed) return { ok: false, code: "SETTLED", reason: "Заявка уже закрыта" };

  if (input.approved) {
    await deps.accrue?.({
      serverId: approval.serverId,
      caseId: approval.caseId,
      previous: previousStatKind,
      next: approval.status.statKind,
      actorUserId: input.deciderUserId,
    });
  }

  await deps.messenger.settle(approval, {
    approvalId: approval.id,
    caseId: approval.caseId,
    caseTitle: approval.case.title,
    caseUrl: approval.case.url,
    statusName: approval.status.name,
    requestedByDiscordId: approval.requestedBy.discordUserId,
    decision: { approved: input.approved, deciderDiscordId: decider.discordUserId, decidedAt: now },
  });

  if (input.approved) {
    await deps.sync.caseChanged(approval.caseId);
    await deps.messenger.announce(approval.serverId, approval.caseId, approval.status.name);
  }

  return { ok: true, statusName: approval.status.name };
}

export interface CancelledApproval {
  location: { channelId: string | null; messageId: string | null; serverId?: string };
  card: ApprovalCard;
}

type ApprovalTx = Pick<PrismaClient, "statusApproval">;

// Отзыв заявки.
export async function cancelOpenApprovalIn(tx: ApprovalTx, caseId: string, actorUserId: string | null): Promise<CancelledApproval | null> {
  const open = await tx.statusApproval.findFirst({
    where: { caseId, state: "PENDING" },
    include: {
      status: { select: { name: true } },
      case: { select: { title: true, url: true } },
      requestedBy: { select: { discordUserId: true } },
    },
  });
  if (!open) return null;

  const cancelled = await tx.statusApproval.updateMany({
    where: { id: open.id, state: "PENDING" },
    data: { state: "CANCELLED", decidedById: actorUserId, decidedAt: new Date() },
  });
  if (cancelled.count === 0) return null;

  return {
    location: { channelId: open.channelId, messageId: open.messageId, serverId: open.serverId },
    card: {
      approvalId: open.id,
      caseId,
      caseTitle: open.case.title,
      caseUrl: open.case.url,
      statusName: open.status.name,
      requestedByDiscordId: open.requestedBy.discordUserId,
      decision: null,
      cancelled: true,
    },
  };
}

export async function settleCancelledApproval(messenger: ApprovalMessengerPort, cancelled: CancelledApproval | null): Promise<void> {
  if (cancelled) await messenger.settle(cancelled.location, cancelled.card);
}

// Отзыв заявки.
export async function cancelOpenApproval(
  deps: { prisma: Db; messenger: ApprovalMessengerPort },
  caseId: string,
  actorUserId: string | null,
): Promise<void> {
  await settleCancelledApproval(deps.messenger, await cancelOpenApprovalIn(deps.prisma, caseId, actorUserId));
}
