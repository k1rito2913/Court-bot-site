import { createLogger, installProcessGuards, loadEnv, requireEnv, useUtf8Console } from "@court/shared";
import { SystemLogger, disconnectPrisma, ensureRuntimeSchema, getPrisma, startHeartbeat } from "@court/db";
import { DiscordOAuth } from "./auth/oauth";
import { SessionService } from "./auth/session";
import type { AppContext } from "./context";
import { buildServer } from "./server";
import { ApprovalService } from "./approvals";
import { applyClaimAccrual } from "./economy";
import { DiscordDirectoryClient } from "@court/notifications";
import { createDiscordSync } from "@court/notifications/discord-sync";
import { RecoveryService } from "./recovery";

async function main(): Promise<void> {
  useUtf8Console();
  const env = loadEnv();
  requireEnv(env, "api");

  const logger = createLogger({ name: "api", level: env.LOG_LEVEL, pretty: !env.isProduction });
  installProcessGuards(logger);
  const prisma = getPrisma(env.DATABASE_URL, logger);
  await ensureRuntimeSchema(prisma, logger);

  const discordSync = createDiscordSync(prisma, env.DISCORD_BOT_TOKEN, logger, env.DISCORD_CASE_COMMAND_ID);
  const { sync, messenger, cases, delivery } = discordSync;

  const ctx: AppContext = {
    prisma,
    env,
    logger,
    journal: new SystemLogger(prisma, logger, "api"),
    sessions: new SessionService(prisma, env.SESSION_TTL_HOURS, logger, env.SESSION_MAX_AGE_HOURS),
    sync,
    cases,
    messenger,
    delivery,
    recovery: new RecoveryService({ prisma, logger, ...discordSync }),
    approvals: new ApprovalService({
      prisma,
      messenger,
      sync,
      applyClaimAccrual: (input) => applyClaimAccrual(ctx, input),
    }),
    discord: new DiscordDirectoryClient(env.DISCORD_BOT_TOKEN, logger),
    oauth: new DiscordOAuth({
      clientId: env.DISCORD_CLIENT_ID,
      clientSecret: env.DISCORD_CLIENT_SECRET ?? "",
      redirectUri: env.OAUTH_REDIRECT_URI ?? env.PUBLIC_WEB_URL,
    }),
  };

  if (!env.RENDER_SECRET) {
    logger.warn("RENDER_SECRET не задан: служебные ссылки рендера подписываются SESSION_SECRET — задайте отдельный ключ");
  }

  if (!env.DISCORD_CLIENT_SECRET) {
    logger.warn("DISCORD_CLIENT_SECRET не задан: вход в панель через Discord недоступен");
  }

  logger.info(
    { redirectUri: env.OAUTH_REDIRECT_URI ?? env.PUBLIC_WEB_URL },
    "Redirect URI для OAuth2 — этот адрес должен быть в Redirects приложения Discord",
  );

  const app = await buildServer(ctx);

  const purge = setInterval(() => {
    void ctx.sessions
      .purgeExpired()
      .then((count) => count > 0 && logger.debug({ count }, "Просроченные сессии удалены"))
      .catch((err) => logger.warn({ err: String(err) }, "Не удалось очистить сессии"));
  }, 3_600_000);
  purge.unref();

  await app.listen({ port: env.API_PORT, host: env.API_HOST });
  logger.info({ host: env.API_HOST, port: env.API_PORT }, "API запущено");

  const heartbeat = startHeartbeat(prisma, "api", () => ({ port: env.API_PORT }), { logger });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, "Остановка API");
    clearInterval(purge);
    await heartbeat.stop();
    await app.close();
    await disconnectPrisma();
    process.exit(0);
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("Не удалось запустить API:", err);
  process.exit(1);
});
