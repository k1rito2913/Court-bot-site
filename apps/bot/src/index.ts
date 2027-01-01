import { createLogger, installProcessGuards, loadEnv, requireEnv, useUtf8Console } from "@court/shared";
import { ApprovalMessenger, DiscordRestDelivery, DiscordSync } from "@court/notifications";
import { createEconomySubmissionService } from "./client/economyService";

// Точка сборки бота.
async function main(): Promise<void> {
  useUtf8Console();
  const env = loadEnv();
  requireEnv(env, "bot");
  const logger = createLogger({ name: "bot", level: env.LOG_LEVEL, pretty: !env.isProduction });
  installProcessGuards(logger);

  const {
    getPrisma,
    disconnectPrisma,
    PrismaCaseRepository,
    PrismaCaseCardRepository,
    PrismaChannelBindingRepository,
    PrismaWorkloadRepository,
    PrismaDeadlineRepository,
    PrismaEventRepository,
    PrismaNotificationOutbox,
    PrismaMemberDirectory,
    PrismaStaffBoardRepository,
    PrismaRoleBindingRepository,
    SystemLogger,
    SafeArtifactRecorder,
    SqlDiscordArtifactRepository,
    prismaExecutor,
    listenOutbox,
    startHeartbeat,
    BOT_COMMANDS_CHANNEL,
    ensureRuntimeSchema,
  } = await import("@court/db");
  const { registerSlashCommands } = await import("./lib/commands.js");
  const { CourtClient } = await import("./client/CourtClient.js");
  const { createApprovalService } = await import("./lib/approvals.js");
  const { auditFromBot } = await import("./lib/audit.js");
  const {
    createStaffService,
    createStatusService,
    createServerService,
    createCaseAdminService,
    createParserAdminService,
    createNotificationSettingsService,
  } = await import("./client/serviceFactory.js");

  const prisma = getPrisma(env.DATABASE_URL, logger);
  await ensureRuntimeSchema(prisma, logger);

  const bindings = new PrismaChannelBindingRepository(prisma);
  const workload = new PrismaWorkloadRepository(prisma);
  const caseCards = new PrismaCaseCardRepository(prisma);
  const roles = new PrismaRoleBindingRepository(prisma);
  const artifacts = new SqlDiscordArtifactRepository(prismaExecutor(prisma));
  const delivery = new DiscordRestDelivery(
    env.DISCORD_BOT_TOKEN,
    new SafeArtifactRecorder(artifacts, logger),
  );

  const sync = new DiscordSync({
    delivery,
    bindings,
    staff: new PrismaStaffBoardRepository(prisma),
    workload,
    cases: caseCards,
    caseInfo: caseCards,
    caseCommandId: env.DISCORD_CASE_COMMAND_ID,
    logger,
  });

  const messenger = new ApprovalMessenger({
    delivery,
    bindings,
    roles,
    cases: caseCards,
    caseInfo: caseCards,
    logger,
  });

  const client = new CourtClient(
    {
      sync,
      roles,
      approvals: createApprovalService({ prisma, messenger, sync, logger }),
      cases: new PrismaCaseRepository(prisma),
      deadlines: new PrismaDeadlineRepository(prisma),
      events: new PrismaEventRepository(prisma),
      outbox: new PrismaNotificationOutbox(prisma),
      members: new PrismaMemberDirectory(prisma),
      caseCards,
      bindings,
      workload,
      staff: createStaffService(prisma),
      statuses: createStatusService(prisma),
      servers: createServerService(prisma),
      caseAdmin: createCaseAdminService(prisma, messenger, logger),
      audit: (input) => auditFromBot(prisma, input),
      journal: new SystemLogger(prisma, logger, "bot"),
      artifacts,
      notifications: createNotificationSettingsService(prisma),
      economy: createEconomySubmissionService(prisma, logger),
      parser: createParserAdminService(
        prisma,
        { retryBaseDelayMs: env.PARSER_RETRY_BASE_DELAY_MS, userAgent: env.PARSER_USER_AGENT },
        logger,
      ),
      clock: { now: () => new Date() },
    },
    env,
    logger,
  );

  client.on("error", (err: Error) => {
    logger.error({ err: err.message, stack: err.stack }, "Ошибка клиента Discord");
  });
  client.on("shardError", (err: Error, shardId: number) => {
    logger.warn({ err: err.message, shardId }, "Ошибка соединения с Discord, переподключение");
  });
  client.on("warn", (message: string) => logger.warn({ message }, "Предупреждение discord.js"));

  let commandsListener: { stop(): Promise<void> } | null = null;

  const heartbeat = startHeartbeat(
    prisma,
    "bot",
    () => ({
      ready: client.isReady(),
      pingMs: client.ws.ping >= 0 ? Math.round(client.ws.ping) : null,
      guilds: client.guilds.cache.size,
      user: client.user?.tag ?? null,
    }),
    { logger },
  );

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, "Остановка бота");
    await heartbeat.stop();
    await commandsListener?.stop();
    await client.shutdown();
    await disconnectPrisma();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  await client.init();

  commandsListener = await listenOutbox(
    env.DATABASE_URL,
    logger,
    () =>
      void registerSlashCommands(client).catch((err: unknown) =>
        logger.error(
          { err: err instanceof Error ? err.message : String(err) },
          "Не удалось перерегистрировать команды",
        ),
      ),
    1_000,
    BOT_COMMANDS_CHANNEL,
  ).catch((err: unknown) => {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      "Подписка на перерегистрацию команд не поднялась",
    );
    return null;
  });
}

// Понятные ошибки старта.
function explainStartupError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string })?.code;

  if (message.includes("TokenInvalid") || message.includes("An invalid token was provided")) {
    return "Discord отклонил токен. Проверьте DISCORD_BOT_TOKEN в .env — он должен быть из раздела Bot, а не Client Secret.";
  }
  if (message.includes("No Description") || message.includes("DiscordAPIError")) {
    return "Discord отклонил запрос при входе. Чаще всего причина — неверный DISCORD_BOT_TOKEN.";
  }
  if (code === "P1001" || message.includes("Can't reach database server")) {
    return "База данных недоступна. Запустите PostgreSQL (docker compose up -d) и проверьте DATABASE_URL.";
  }
  if (message.includes("Disallowed intents") || message.includes("disallowed intents")) {
    return "Не выданы привилегированные интенты. В Discord Developer Portal → Bot включите Server Members Intent.";
  }
  return message;
}

main().catch((err) => {
  console.error(`Не удалось запустить бота: ${explainStartupError(err)}`);
  if (process.env.LOG_LEVEL === "debug") console.error(err);
  process.exit(1);
});
