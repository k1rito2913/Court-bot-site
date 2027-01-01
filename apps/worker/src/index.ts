import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { createLogger, installProcessGuards, loadEnv, requireEnv, useUtf8Console } from "@court/shared";
import { DiscordRestDelivery, DiscordSync } from "@court/notifications";
import { expireWarrants, listenOutbox, purgeTechnicalAuditLogs, reconcileClaimAccruals } from "@court/db";
import {
  QUEUE_NAMES,
  createQueue,
  createWorker,
  ensureRedisAvailable,
  type ParserJobData,
} from "./queues";
import { syncParserSchedules } from "./scheduler";
import { runParserJob, type ParserJobDeps } from "./jobs/parser.job";
import { runStaleSweep } from "./jobs/stale.job";
import { runDeadlineSweep } from "./jobs/deadline.job";
import { runNotificationDispatch } from "./jobs/notification.job";

// Точка сборки воркера.
async function main(): Promise<void> {
  useUtf8Console();
  const env = loadEnv();
  requireEnv(env, "worker");
  const logger = createLogger({ name: "worker", level: env.LOG_LEVEL, pretty: !env.isProduction });
  installProcessGuards(logger);

  if (!env.WORKER_ENABLED) {
    logger.warn("WORKER_ENABLED=false — воркер не запускается");
    return;
  }

  const {
    getPrisma,
    disconnectPrisma,
    DbLockService,
    PrismaCaseRepository,
    PrismaCaseCardRepository,
    PrismaChannelBindingRepository,
    PrismaDeadlineRepository,
    PrismaEventRepository,
    PrismaMemberDirectory,
    PrismaMessageRepository,
    PrismaNotificationRepository,
    PrismaParserConfigRepository,
    PrismaParserRunRepository,
    PrismaStaffBoardRepository,
    PrismaRoleBindingRepository,
    PrismaStaleRepository,
    PrismaWorkloadRepository,
    SystemLogger,
    SafeArtifactRecorder,
    SqlDiscordArtifactRepository,
    prismaExecutor,
    ensureRuntimeSchema,
    startHeartbeat,
  } = await import("@court/db");

  const prisma = getPrisma(env.DATABASE_URL, logger);
  await ensureRuntimeSchema(prisma, logger);

  const journal = new SystemLogger(prisma, logger, "worker");
  await ensureRedisAvailable(env.REDIS_URL, logger);

  const connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });

  let redisWarned = false;
  connection.on("error", (err) => {
    if (redisWarned) return;
    redisWarned = true;
    logger.error({ err: err.message }, "Соединение с Redis потеряно, идут переподключения");
  });
  connection.on("ready", () => {
    if (redisWarned) logger.info("Соединение с Redis восстановлено");
    redisWarned = false;
  });

  const repos = {
    cases: new PrismaCaseRepository(prisma),
    caseCards: new PrismaCaseCardRepository(prisma),
    bindings: new PrismaChannelBindingRepository(prisma),
    messages: new PrismaMessageRepository(prisma),
    events: new PrismaEventRepository(prisma),
    deadlines: new PrismaDeadlineRepository(prisma),
    notifications: new PrismaNotificationRepository(prisma),
    members: new PrismaMemberDirectory(prisma),
    parserConfigs: new PrismaParserConfigRepository(prisma),
    parserRuns: new PrismaParserRunRepository(prisma),
    locks: new DbLockService(prisma),
  };

  const delivery = new DiscordRestDelivery(
    env.DISCORD_BOT_TOKEN,
    new SafeArtifactRecorder(new SqlDiscordArtifactRepository(prismaExecutor(prisma)), logger),
  );
  const sync = new DiscordSync({
    delivery,
    bindings: repos.bindings,
    staff: new PrismaStaffBoardRepository(prisma),
    workload: new PrismaWorkloadRepository(prisma),
    cases: repos.caseCards,
    caseInfo: repos.caseCards,
    caseCommandId: env.DISCORD_CASE_COMMAND_ID,
    logger,
  });

  const loadDocumentTypes = async (serverId: string) => {
    const rows = await prisma.documentType.findMany({
      where: { isActive: true, OR: [{ serverId }, { serverId: null }] },
      orderBy: { priority: "asc" },
    });

    const byKey = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const current = byKey.get(row.key);
      if (!current || (current.serverId === null && row.serverId !== null)) byKey.set(row.key, row);
    }

    return [...byKey.values()].map((row) => ({
      id: row.id,
      key: row.key,
      name: row.name,
      priority: row.priority,
      patterns: Array.isArray(row.patterns) ? (row.patterns as never[]) : [],
      startsDeadline: row.startsDeadline,
      closesDeadline: row.closesDeadline,
    }));
  };

  const recordImport: NonNullable<ParserJobDeps["recordImport"]> = async ({ serverId, parserConfigId, summary, after }) => {
    await prisma.auditLog.create({
      data: { serverId, action: "PARSER_CASES_IMPORTED", entity: "parser", entityId: parserConfigId, summary, origin: "worker", after },
    });
  };

  const parserQueue = createQueue(QUEUE_NAMES.parser, connection, logger);
  const maintenanceQueue = createQueue(QUEUE_NAMES.deadlines, connection, logger);

  const workers: Worker[] = [
    createWorker(
      QUEUE_NAMES.parser,
      async (job) => {
        const data = job.data as ParserJobData;
        return runParserJob(
          { ...repos, loadDocumentTypes, outbox: repos.notifications, env, logger, journal: journal.child("parser"), recordImport },
          { parserConfigId: data.parserConfigId, isManual: data.isManual, existingRunId: data.existingRunId },
        );
      },
      connection,
      logger,
      2,
    ),
    createWorker(
      QUEUE_NAMES.deadlines,
      async (job) => {
        if (job.name === "notifications") {
          await dispatchNotifications();
          return;
        }

        // Шаг обслуживания.
        const step = async (name: string, run: () => Promise<void>): Promise<void> => {
          try {
            await run();
          } catch (err) {
            journal.error(`Шаг обслуживания «${name}» завершился ошибкой`, {
              step: name,
              err: err instanceof Error ? err.message : String(err),
            });
          }
        };

        await step("ручные запуски парсера", async () => {
          const queued = await repos.parserRuns.claimQueued(5);
          for (const request of queued) {
            journal.info("Взят ручной запуск парсера", { runId: request.id });
            const data: ParserJobData = { parserConfigId: request.parserConfigId, isManual: true, existingRunId: request.id };
            try {
              await parserQueue.add("manual", data, { jobId: `manual-${request.id}`, attempts: 1 });
            } catch (err) {
              logger.warn({ runId: request.id, err: err instanceof Error ? err.message : String(err) }, "Очередь парсера недоступна — ручной запуск выполняется в задании обслуживания");
              await runParserJob(
                { ...repos, loadDocumentTypes, outbox: repos.notifications, env, logger, journal: journal.child("parser"), recordImport },
                { parserConfigId: request.parserConfigId, isManual: true, existingRunId: request.id },
              );
            }
          }
        });

        await step("сроки ответа", async () => {
          const servers = await prisma.server.findMany({
            where: { deletedAt: null, isActive: true },
            select: { id: true, deadlineWarningHours: true, deadlineEscalationHours: true },
          });

          await runDeadlineSweep({
            deadlines: repos.deadlines,
            outbox: repos.notifications,
            cases: repos.caseCards,
            logger,
            servers,
          });
        });

        await step("простой обращений", () =>
          runStaleSweep({
            prisma,
            cases: new PrismaStaleRepository(prisma),
            roles: new PrismaRoleBindingRepository(prisma),
            outbox: repos.notifications,
            logger,
          }),
        );

        await step("истёкшие ордера", async () => {
          const expired = await expireWarrants(prisma);
          if (expired > 0) journal.info("Ордера с истёкшим сроком переведены в «Срок истёк»", { count: expired });
        });

        await step("сверка начислений", async () => {
          const fixed = await reconcileClaimAccruals(prisma, logger);
          if (fixed.accrued || fixed.reversed) journal.warn("Сверка начислений исправила расхождения", fixed);
        });
      },
      connection,
      logger,
      1,
    ),
  ];

  const dispatchNotifications = (): Promise<void> =>
    runNotificationDispatch({
      notifications: repos.notifications,
      sync,
      delivery,
      cases: repos.caseCards,
      roles: new PrismaRoleBindingRepository(prisma),
      caseCommandId: env.DISCORD_CASE_COMMAND_ID,
      logger,
    });

  let dispatching = false;
  let signalledAgain = false;

  const dispatchOnSignal = async (): Promise<void> => {
    if (dispatching) {
      signalledAgain = true;
      return;
    }

    dispatching = true;
    try {
      do {
        signalledAgain = false;
        await dispatchNotifications();
      } while (signalledAgain);
    } catch (err: unknown) {
      logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        "Проход очереди по сигналу завершился ошибкой",
      );
    } finally {
      dispatching = false;
    }
  };

  const outbox = await listenOutbox(env.DATABASE_URL, logger, () => void dispatchOnSignal()).catch(
    (err: unknown) => {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        "Подписка на очередь не поднялась, уведомления пойдут по расписанию",
      );
      return null;
    },
  );

  await syncParserSchedules({ queue: parserQueue, parserConfigs: repos.parserConfigs, logger });

  await maintenanceQueue.upsertJobScheduler(
    "deadline-sweep",
    { pattern: env.DEADLINE_SWEEP_CRON },
    { name: "deadlines" },
  );
  await maintenanceQueue.upsertJobScheduler(
    "notification-dispatch",
    { pattern: env.NOTIFICATION_DISPATCH_CRON },
    { name: "notifications" },
  );

  const resync = setInterval(() => {
    void syncParserSchedules({ queue: parserQueue, parserConfigs: repos.parserConfigs, logger }).catch(
      (err) => logger.error({ err: String(err) }, "Не удалось пересинхронизировать расписание"),
    );
  }, 60_000);

  journal.info("Воркер запущен", {
    deadlineSweepCron: env.DEADLINE_SWEEP_CRON,
    notificationCron: env.NOTIFICATION_DISPATCH_CRON,
    outboxSignal: outbox !== null,
  });

  const heartbeat = startHeartbeat(
    prisma,
    "worker",
    async () => ({
      workers: workers.length,
      parserWaiting: await parserQueue.getWaitingCount().catch(() => null),
      parserActive: await parserQueue.getActiveCount().catch(() => null),
    }),
    { logger },
  );

  // Чистка журналов.
  const purgeJournals = (): void => {
    void journal.purgeOlderThan(30).catch((err: unknown) =>
      logger.warn(
        { err: err instanceof Error ? err.message : String(err), operation: "purge:system_log" },
        "Не удалось подчистить технический журнал",
      ),
    );
    void purgeTechnicalAuditLogs(prisma, env.AUDIT_TECH_RETENTION_DAYS)
      .then((count) => count > 0 && journal.info("Удалены старые технические записи журнала действий", { count, days: env.AUDIT_TECH_RETENTION_DAYS }))
      .catch((err: unknown) =>
        logger.warn(
          { err: err instanceof Error ? err.message : String(err), operation: "purge:audit_logs" },
          "Не удалось подчистить журнал действий",
        ),
      );
  };
  const purge = setInterval(purgeJournals, 24 * 3_600_000);
  setTimeout(purgeJournals, 5 * 60_000).unref();
  purge.unref();

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, "Остановка воркера");

    clearInterval(resync);
    clearInterval(purge);
    await heartbeat.stop();
    await outbox?.stop();
    await Promise.all(workers.map((w) => w.close()));
    await Promise.all([parserQueue.close(), maintenanceQueue.close()]);
    connection.disconnect();
    await disconnectPrisma();
    process.exit(0);
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error(`Не удалось запустить воркер: ${err instanceof Error ? err.message : String(err)}`);
  if (process.env.LOG_LEVEL === "debug") console.error(err);
  process.exit(1);
});

export type { Queue };
