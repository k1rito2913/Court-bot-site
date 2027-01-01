import {
  COURT_TIME_ZONE,
  findHearingClash,
  hearingClashProblem,
  hearingLeadTimeProblem,
  type ScheduledHearing,
} from "@court/core";
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "./generated/client";
import { notifyOutbox } from "./outbox-signal";

export interface HearingSlotInput {
  serverId: string;
  caseId: string;
  hearingAt: Date | null;
  place: string | null;
  timeChanged: boolean;
  placeChanged: boolean;
  now?: Date;
}

export class HearingSlotTaken extends Error {}

type Reader = Pick<PrismaClient, "case" | "server">;

async function clashIn(db: Reader, input: HearingSlotInput, timeZone: string): Promise<string | null> {
  if (!input.hearingAt || !input.place) return null;

  const gap = 60 * 60_000;
  const rows = await db.case.findMany({
    where: {
      server: { deletedAt: null },
      id: { not: input.caseId },
      archivedAt: null,
      OR: [{ statusId: null }, { status: { isTerminal: false } }],
      hearingPlace: input.place,
      hearingAt: {
        gt: new Date(input.hearingAt.getTime() - gap),
        lt: new Date(input.hearingAt.getTime() + gap),
      },
    },
    select: { id: true, title: true, hearingAt: true },
  });

  const others: ScheduledHearing[] = rows
    .filter((row) => row.hearingAt)
    .map((row) => ({ caseId: row.id, caseTitle: row.title, hearingAt: row.hearingAt! }));

  const clash = findHearingClash(input.hearingAt, others);
  return clash ? hearingClashProblem(clash, input.place, timeZone) : null;
}

async function timeZoneOf(_db: Reader, _serverId: string): Promise<string> {
  return COURT_TIME_ZONE;
}

// Проверка заседания.
export async function checkHearingSlot(prisma: Reader, input: HearingSlotInput): Promise<string | null> {
  if (!input.hearingAt) return null;
  if (!input.timeChanged && !input.placeChanged) return null;

  const timeZone = await timeZoneOf(prisma, input.serverId);

  if (input.timeChanged) {
    const early = hearingLeadTimeProblem(input.hearingAt, input.now ?? new Date(), timeZone);
    if (early) return early;
  }

  return clashIn(prisma, input, timeZone);
}

export type HearingTx = Prisma.TransactionClient;

// Запись заседания под блокировкой.
export async function applyHearingAtomically(
  prisma: PrismaClient,
  input: HearingSlotInput,
  data: Prisma.CaseUncheckedUpdateInput,
  within?: (tx: HearingTx) => Promise<void>,
): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      if (input.hearingAt && input.place && (input.timeChanged || input.placeChanged)) {
        await tx.$queryRawUnsafe(
          `SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext($1))`,
          `hearing:${input.place}`,
        );

        const problem = await clashIn(tx, input, await timeZoneOf(tx, input.serverId));
        if (problem) throw new HearingSlotTaken(problem);
      }

      await tx.case.update({ where: { id: input.caseId }, data });
      if (within) await within(tx);
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}

export async function recordHearingEvent(
  db: HearingTx | PrismaClient,
  input: {
    serverId: string;
    caseId: string;
    previousAt: Date | null;
    previousPlace: string | null;
    nextAt: Date | null;
    nextPlace: string | null;
    actorUserId?: string | null;
  },
): Promise<void> {
  const type =
    input.nextAt === null
      ? "HEARING_CANCELLED"
      : input.previousAt !== null && input.previousAt.getTime() !== input.nextAt.getTime()
        ? "HEARING_POSTPONED"
        : "HEARING_SCHEDULED";
  if (type === "HEARING_CANCELLED" && input.previousAt === null) return;

  const payload =
    type === "HEARING_CANCELLED"
      ? { previousHearingAt: input.previousAt?.toISOString() ?? null, previousHearingPlace: input.previousPlace }
      : {
          previousHearingAt: input.previousAt?.toISOString() ?? null,
          previousHearingPlace: input.previousPlace,
          hearingAt: input.nextAt!.toISOString(),
          hearingPlace: input.nextPlace,
        };

  await db.caseEvent.create({
    data: {
      serverId: input.serverId,
      caseId: input.caseId,
      type,
      idempotencyKey: `hearing:${randomUUID()}`,
      payload,
      actorUserId: input.actorUserId ?? null,
    },
  });
}

export interface HearingNotice {
  dedupeKey: string;
  payload: { caseId: string; caseTitle: string; caseUrl: string };
}

async function enqueueHearingNotice(tx: HearingTx, serverId: string, notice: HearingNotice): Promise<void> {
  await tx.notification.createMany({
    data: [{ serverId, eventType: "HEARING_SCHEDULED", dedupeKey: notice.dedupeKey, payload: notice.payload, status: "PENDING" }],
    skipDuplicates: true,
  });
}

export type HearingRefusal = "LEAD_TIME" | "SLOT_TAKEN";
export type HearingResult = { ok: true; changed: boolean } | { ok: false; reason: HearingRefusal; message: string };

export interface SaveHearingInput {
  serverId: string;
  caseId: string;
  previous: { hearingAt: Date | null; hearingPlace: string | null };
  hearingAt: Date;
  hearingPlace: string;
  extra?: Prisma.CaseUncheckedUpdateInput;
  actorUserId?: string | null;
  notice: HearingNotice;
  within?: (tx: HearingTx) => Promise<void>;
  now?: Date;
}

// Назначить или перенести заседание.
export async function saveHearing(prisma: PrismaClient, input: SaveHearingInput): Promise<HearingResult> {
  const timeChanged = !input.previous.hearingAt || input.previous.hearingAt.getTime() !== input.hearingAt.getTime();
  const placeChanged = (input.previous.hearingPlace ?? null) !== input.hearingPlace;
  const slot: HearingSlotInput = {
    serverId: input.serverId,
    caseId: input.caseId,
    hearingAt: input.hearingAt,
    place: input.hearingPlace,
    timeChanged,
    placeChanged,
    now: input.now,
  };

  if (timeChanged) {
    const early = hearingLeadTimeProblem(input.hearingAt, input.now ?? new Date(), COURT_TIME_ZONE);
    if (early) return { ok: false, reason: "LEAD_TIME", message: early };
  }
  if (timeChanged || placeChanged) {
    const clash = await clashIn(prisma, slot, COURT_TIME_ZONE);
    if (clash) return { ok: false, reason: "SLOT_TAKEN", message: clash };
  }

  try {
    await applyHearingAtomically(
      prisma,
      slot,
      {
        ...(timeChanged ? { hearingAt: input.hearingAt } : {}),
        ...(placeChanged ? { hearingPlace: input.hearingPlace } : {}),
        ...(input.extra ?? {}),
      },
      async (tx) => {
        if (input.within) await input.within(tx);
        if (timeChanged || placeChanged) {
          await recordHearingEvent(tx, {
            serverId: input.serverId,
            caseId: input.caseId,
            previousAt: input.previous.hearingAt,
            previousPlace: input.previous.hearingPlace,
            nextAt: input.hearingAt,
            nextPlace: input.hearingPlace,
            actorUserId: input.actorUserId ?? null,
          });
        }
        await enqueueHearingNotice(tx, input.serverId, input.notice);
      },
    );
  } catch (err) {
    if (err instanceof HearingSlotTaken) return { ok: false, reason: "SLOT_TAKEN", message: err.message };
    throw err;
  }

  notifyOutbox(prisma);
  return { ok: true, changed: timeChanged || placeChanged };
}

// Отменить заседание.
export async function cancelHearing(
  prisma: PrismaClient,
  input: {
    serverId: string;
    caseId: string;
    previous: { hearingAt: Date | null; hearingPlace: string | null };
    actorUserId?: string | null;
    notice: HearingNotice;
  },
): Promise<{ changed: boolean }> {
  if (!input.previous.hearingAt) return { changed: false };
  await prisma.$transaction(async (tx) => {
    await tx.case.update({ where: { id: input.caseId }, data: { hearingAt: null, hearingPlace: null } });
    await recordHearingEvent(tx, {
      serverId: input.serverId,
      caseId: input.caseId,
      previousAt: input.previous.hearingAt,
      previousPlace: input.previous.hearingPlace,
      nextAt: null,
      nextPlace: null,
      actorUserId: input.actorUserId ?? null,
    });
    await enqueueHearingNotice(tx, input.serverId, input.notice);
  });
  notifyOutbox(prisma);
  return { changed: true };
}
