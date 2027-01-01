import {
  EconomyService,
  claimAccrualDecision,
  claimServiceKey,
  type StatusStatKind,
} from "@court/core";
import type { Logger } from "@court/shared";
import type { PrismaClient } from "./generated/client";
import {
  SqlEconomySettingsRepository,
  SqlFinancialOperationRepository,
  SqlServicePriceRepository,
} from "./economy.repository";
import { prismaExecutor } from "./sql-executor";

export interface StatusTransition {
  serverId: string;
  caseId: string;
  previous: StatusStatKind | null;
  next: StatusStatKind | null;
  actorUserId: string | null;
  occurredAt?: Date;
}

export type ClaimAccrualResult = "none" | "accrued" | "duplicate" | "reversed" | "no-price" | "failed";

async function presidingMemberId(prisma: PrismaClient, caseId: string): Promise<string | null> {
  const active = await prisma.caseAssignment.findFirst({
    where: { caseId, role: "JUDGE", activeFlag: true },
    orderBy: [{ isPresiding: "desc" }, { assignedAt: "asc" }],
    select: { memberId: true },
  });
  if (active) return active.memberId;

  const latest = await prisma.caseAssignment.findFirst({
    where: { caseId, role: "JUDGE" },
    orderBy: { assignedAt: "desc" },
    select: { memberId: true },
  });

  return latest?.memberId ?? null;
}

// Начисление за иск.
export async function applyClaimAccrual(
  prisma: PrismaClient,
  logger: Logger,
  transition: StatusTransition,
  origin: "panel" | "bot" | "worker" = "panel",
  options: { quietNoPrice?: boolean } = {},
): Promise<ClaimAccrualResult> {
  const decision = claimAccrualDecision(transition.previous, transition.next);
  if (decision === "none") return "none";

  const sql = prismaExecutor(prisma);
  const service = new EconomyService({
    operations: new SqlFinancialOperationRepository(sql),
    settings: new SqlEconomySettingsRepository(sql),
    prices: new SqlServicePriceRepository(sql),
    logger,
  });

  try {
    if (decision === "reverse") {
      const reason = "Обращение выведено из рассмотренного статуса";
      const reversed = await service.reverseClaim(transition.serverId, transition.caseId, reason, transition.actorUserId);
      if (!reversed) return "none";

      // Запись видна только в журнале среды разработчика и не должна мешать самой отмене.
      try {
        await prisma.auditLog.create({
          data: {
            serverId: transition.serverId,
            actorId: transition.actorUserId,
            origin,
            action: "ECONOMY_CLAIM_REVERSED",
            entity: "case",
            entityId: transition.caseId,
            summary: `Отменено начисление за рассмотрение обращения: ${reason.toLowerCase()}`,
            after: { reason },
          },
        });
      } catch (error) {
        logger.warn({ caseId: transition.caseId, err: error instanceof Error ? error.message : String(error) }, "Не удалось записать отмену начисления в журнал");
      }
      return "reversed";
    }

    const caseRow = await prisma.case.findUnique({
      where: { id: transition.caseId },
      select: { parserConfigId: true },
    });

    const outcome = await service.accrueForClaim({
      serverId: transition.serverId,
      caseId: transition.caseId,
      memberId: await presidingMemberId(prisma, transition.caseId),
      serviceKey: claimServiceKey(caseRow?.parserConfigId ?? null),
      actorUserId: transition.actorUserId,
      occurredAt: transition.occurredAt ?? new Date(),
    });

    if (outcome.status === "no-price") {
      if (!options.quietNoPrice) {
        await journal(prisma, logger, {
          level: "warn",
          source: origin,
          serverId: transition.serverId,
          message: "Начисление за иск пропущено: не задана стоимость услуги",
          context: { caseId: transition.caseId, serviceKey: outcome.serviceKey },
        });
      }
      return "no-price";
    }

    if (outcome.status === "accrued" && outcome.created) {
      await prisma.auditLog.create({
        data: {
          serverId: transition.serverId,
          actorId: transition.actorUserId,
          origin,
          action: "ECONOMY_CLAIM_ACCRUED",
          entity: "case",
          entityId: transition.caseId,
          summary:
            `Начислено за рассмотрение обращения: ` +
            `${(outcome.operation.amountTotal / 100).toLocaleString("ru-RU")} ` +
            `(${outcome.operation.idempotencyKey})`,
        },
      });
      return "accrued";
    }
    return "duplicate";
  } catch (error) {
    await journal(prisma, logger, {
      level: "error",
      source: origin,
      serverId: transition.serverId,
      message: "Не удалось применить финансовые последствия смены статуса — сверка повторит",
      context: {
        caseId: transition.caseId,
        decision,
        err: error instanceof Error ? error.message : String(error),
      },
    });
    return "failed";
  }
}

async function journal(
  prisma: PrismaClient,
  logger: Logger,
  entry: { level: "warn" | "error"; source: string; serverId: string; message: string; context: Record<string, unknown> },
): Promise<void> {
  logger[entry.level]({ source: entry.source, serverId: entry.serverId, ...entry.context }, entry.message);
  await prisma.systemLog
    .create({
      data: {
        level: entry.level,
        source: entry.source,
        serverId: entry.serverId,
        message: entry.message,
        context: entry.context as never,
      },
    })
    .catch((err: unknown) =>
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, "Не удалось записать системный журнал"),
    );
}

// Сверка начислений.
export async function reconcileClaimAccruals(
  prisma: PrismaClient,
  logger: Logger,
  options: { windowDays?: number; limit?: number } = {},
): Promise<{ accrued: number; reversed: number; failed: number }> {
  const windowDays = options.windowDays ?? 7;
  const limit = options.limit ?? 200;
  const since = new Date(Date.now() - windowDays * 86_400_000);

  const rows = await prisma.$queryRaw<
    { case_id: string; server_id: string; stat_kind: StatusStatKind | null; status_changed_at: Date | null }[]
  >`
    SELECT * FROM (
      SELECT c."id"::text AS "case_id", c."server_id"::text AS "server_id", s."stat_kind"::text AS "stat_kind",
             c."status_changed_at"
        FROM "moderation"."cases" c
        JOIN "moderation"."case_statuses" s ON s."id" = c."status_id" AND s."stat_kind" = 'RESOLVED'
       WHERE c."status_changed_at" >= ${since}
         AND NOT EXISTS (
               SELECT 1 FROM "payments"."financial_operations" o
                WHERE o."case_id" = c."id" AND o."type" = 'CLAIM' AND o."status" = 'POSTED')
         AND EXISTS (
               SELECT 1 FROM "payments"."service_prices" p
                WHERE p."server_id" = c."server_id" AND p."effective_to" IS NULL AND p."is_active" AND p."price" > 0
                  AND p."key" = COALESCE('claim:' || c."parser_config_id"::text, 'claim_default'))
      UNION ALL
      SELECT c."id"::text, c."server_id"::text, s."stat_kind"::text, c."status_changed_at"
        FROM "moderation"."cases" c
        LEFT JOIN "moderation"."case_statuses" s ON s."id" = c."status_id"
       WHERE c."status_changed_at" >= ${since}
         AND s."stat_kind" IS DISTINCT FROM 'RESOLVED'
         AND EXISTS (
               SELECT 1 FROM "payments"."financial_operations" o
                WHERE o."case_id" = c."id" AND o."type" = 'CLAIM' AND o."status" = 'POSTED')
    ) pending
    ORDER BY "status_changed_at" DESC
    LIMIT ${limit}`;

  const result = { accrued: 0, reversed: 0, failed: 0 };
  for (const row of rows) {
    const resolved = row.stat_kind === "RESOLVED";
    const outcome = await applyClaimAccrual(
      prisma,
      logger,
      {
        serverId: row.server_id,
        caseId: row.case_id,
        previous: resolved ? null : "RESOLVED",
        next: resolved ? "RESOLVED" : row.stat_kind,
        actorUserId: null,
        occurredAt: row.status_changed_at ?? undefined,
      },
      "worker",
      { quietNoPrice: true },
    );
    if (outcome === "accrued") result.accrued += 1;
    else if (outcome === "reversed") result.reversed += 1;
    else if (outcome === "failed") result.failed += 1;
  }
  return result;
}
