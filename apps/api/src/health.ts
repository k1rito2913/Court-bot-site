import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { HEARTBEAT_INTERVAL_MS, readHeartbeats, type HeartbeatRow } from "@court/db";
import type { AppContext } from "./context";
import type { Guards } from "./middleware/rbac";

export type ComponentStatus = "HEALTHY" | "DEGRADED" | "ERROR" | "DOWN" | "DISABLED" | "UNKNOWN";

export interface ComponentHealth {
  name: string;
  status: ComponentStatus;
  message: string;
  latencyMs: number | null;
  details: Record<string, unknown>;
}

const SLOW_MS = 1_000;

const HEARTBEAT_WINDOW_MINUTES = 15;

const STALE_SECONDS = Math.round((HEARTBEAT_INTERVAL_MS * 3) / 1000);

function duration(seconds: number): string {
  if (seconds < 90) return `${seconds} с`;
  if (seconds < 5_400) return `${Math.round(seconds / 60)} мин`;
  if (seconds < 172_800) return `${Math.round(seconds / 3_600)} ч`;
  return `${Math.round(seconds / 86_400)} дн`;
}

function liveness(hb: HeartbeatRow | undefined, label: string) {
  if (!hb) return { alive: false as const, known: false as const, message: `${label} ни разу не присылал сигнал «я жив»` };
  const base = { startedAt: hb.startedAt.toISOString(), lastSeenAt: hb.lastSeenAt.toISOString(), instance: hb.instance };
  if (hb.stoppedAt && hb.ageSeconds > 5) {
    return { alive: false as const, known: true as const, base, message: `Остановлен штатно ${duration(hb.ageSeconds)} назад` };
  }
  if (hb.ageSeconds > STALE_SECONDS) {
    return { alive: false as const, known: true as const, base, message: `Не выходит на связь уже ${duration(hb.ageSeconds)}` };
  }
  return { alive: true as const, known: true as const, base, message: "" };
}

// Обёртка проверки.
async function probe(
  name: string,
  check: () => Promise<Omit<ComponentHealth, "name" | "latencyMs">>,
): Promise<ComponentHealth> {
  const startedAt = Date.now();

  try {
    const result = await check();
    const latencyMs = Date.now() - startedAt;

    return {
      name,
      latencyMs,
      ...result,
      status:
        result.status === "HEALTHY" && latencyMs > SLOW_MS ? "DEGRADED" : result.status,
    };
  } catch (err) {
    return {
      name,
      status: "DOWN",
      message: err instanceof Error ? err.message : String(err),
      latencyMs: Date.now() - startedAt,
      details: {},
    };
  }
}

function worst(components: ComponentHealth[]): ComponentStatus {
  if (components.some((c) => c.status === "DOWN")) return "DOWN";
  if (components.some((c) => c.status === "ERROR")) return "ERROR";
  if (components.some((c) => c.status === "DEGRADED")) return "DEGRADED";
  if (components.every((c) => c.status === "UNKNOWN" || c.status === "DISABLED")) return "UNKNOWN";
  return "HEALTHY";
}

export function registerHealthRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: Guards,
): void {
  const since = (minutes: number) => new Date(Date.now() - minutes * 60_000);

  const database = () =>
    probe("database", async () => {
      await ctx.prisma.$queryRaw`SELECT 1`;
      return { status: "HEALTHY", message: "Соединение установлено", details: {} };
    });

  const queue = () =>
    probe("queue", async () => {
      const [pending, processing, failed, stuck] = await Promise.all([
        ctx.prisma.notification.count({ where: { status: "PENDING" } }),
        ctx.prisma.notification.count({ where: { status: "PROCESSING" } }),
        ctx.prisma.notification.count({
          where: { status: "FAILED", failedAt: { gte: since(60) } },
        }),
        ctx.prisma.notification.count({
          where: { status: "PROCESSING", processingAt: { lt: since(10) } },
        }),
      ]);

      const details = { pending, processing, failedLastHour: failed, stuck };

      if (stuck > 0) {
        return {
          status: "DEGRADED",
          message: `Строк зависло в обработке: ${stuck}`,
          details,
        };
      }

      if (pending > 500) {
        return { status: "DEGRADED", message: `Очередь растёт: ${pending}`, details };
      }

      return { status: "HEALTHY", message: "Очередь разбирается", details };
    });

  const api = () =>
    probe("api", async () => ({
      status: "HEALTHY",
      message: "Работает",
      details: {
        uptimeSeconds: Math.round(process.uptime()),
        rssMb: Math.round(process.memoryUsage().rss / 1_048_576),
        node: process.version,
      },
    }));

  const worker = (heartbeats: Map<string, HeartbeatRow>) =>
    probe("worker", async () => {
      const [recentlySent, waiting] = await Promise.all([
        ctx.prisma.notification.count({
          where: { status: "SENT", sentAt: { gte: since(HEARTBEAT_WINDOW_MINUTES) } },
        }),
        ctx.prisma.notification.count({
          where: { status: "PENDING", scheduledFor: { lt: since(5) } },
        }),
      ]);
      const hb = heartbeats.get("worker");
      const live = liveness(hb, "Воркер");
      const details = { ...(live.known ? live.base : {}), ...(hb?.details ?? {}), sentLast15Min: recentlySent, overdueInQueue: waiting };

      if (live.known && !live.alive) return { status: "DOWN", message: live.message, details };
      if (live.alive) {
        if (waiting > 0 && recentlySent === 0) {
          return { status: "DEGRADED", message: `Работает, но есть просроченные уведомления: ${waiting}`, details };
        }
        return { status: "HEALTHY", message: "Работает", details };
      }

      if (waiting > 0 && recentlySent === 0) {
        return { status: "DOWN", message: "Есть просроченные задания, но отправок нет — воркер не разбирает очередь", details };
      }
      if (recentlySent > 0) return { status: "HEALTHY", message: "Уведомления доставляются", details };
      return { status: "UNKNOWN", message: live.message, details };
    });

  const bot = (heartbeats: Map<string, HeartbeatRow>) =>
    probe("bot", async () => {
      const [lastLog, errors] = await Promise.all([
        ctx.prisma.systemLog.findFirst({
          where: { source: "bot" },
          orderBy: { createdAt: "desc" },
          select: { createdAt: true, level: true },
        }),
        ctx.prisma.systemLog.count({
          where: { source: "bot", level: "error", createdAt: { gte: since(60) } },
        }),
      ]);
      const hb = heartbeats.get("bot");
      const live = liveness(hb, "Бот");
      const details = { ...(live.known ? live.base : {}), ...(hb?.details ?? {}), lastLogAt: lastLog?.createdAt ?? null, errorsLastHour: errors };

      if (live.known && !live.alive) return { status: "DOWN", message: live.message, details };
      if (live.alive) {
        if (hb?.details.ready === false) return { status: "DEGRADED", message: "Процесс работает, но не подключён к Discord", details };
        if (errors > 0) return { status: "DEGRADED", message: `Работает, ошибок за час: ${errors}`, details };
        return { status: "HEALTHY", message: "Работает, подключён к Discord", details };
      }

      if (!lastLog) return { status: "UNKNOWN", message: live.message, details };
      if (errors > 0) return { status: "DEGRADED", message: `Ошибок за час: ${errors}`, details };
      return { status: "HEALTHY", message: "Бот активен (по журналу)", details };
    });

  const parser = (heartbeats: Map<string, HeartbeatRow>) =>
    probe("parser", async () => {
      const configs = await ctx.prisma.parserConfig.findMany({
        where: { isEnabled: true },
        select: { name: true, displayName: true, intervalSeconds: true, lastRunAt: true, lastSuccessAt: true, lastError: true, consecutiveFailures: true },
      });
      const now = Date.now();
      const failing = configs.filter((c) => c.consecutiveFailures >= 3);
      const stale = configs.filter((c) => !c.lastRunAt || now - c.lastRunAt.getTime() > Math.max(3 * c.intervalSeconds * 1000, 15 * 60_000));
      const lastSuccess = configs.reduce<Date | null>((acc, c) => (c.lastSuccessAt && (!acc || c.lastSuccessAt > acc) ? c.lastSuccessAt : acc), null);
      const details = { enabled: configs.length, failing: failing.length, stale: stale.length, lastSuccessAt: lastSuccess };

      if (configs.length === 0) return { status: "DISABLED", message: "Выключен: ни один раздел форума не включён", details };
      const workerLive = liveness(heartbeats.get("worker"), "Воркер");
      if (workerLive.known && !workerLive.alive) {
        return { status: "DOWN", message: `Не работает: воркер, который опрашивает форум, недоступен (${workerLive.message.toLowerCase()})`, details };
      }
      if (failing.length > 0) {
        const first = failing[0]!;
        return {
          status: "ERROR",
          message: `Ошибки в разделах: ${failing.length}${first.lastError ? ` — «${first.displayName ?? first.name}»: ${first.lastError.slice(0, 160)}` : ""}`,
          details,
        };
      }
      if (stale.length > 0) return { status: "DEGRADED", message: `Давно не опрашивались разделов: ${stale.length}`, details };
      return { status: "HEALTHY", message: `Работает: разделов ${configs.length}`, details };
    });

  const web = () =>
    probe("web", async () => {
      const index = join(process.cwd(), "apps", "web", "dist", "index.html");
      if (existsSync(index)) {
        return { status: "HEALTHY", message: "Работает: сборка на месте, раздаётся API", details: { builtAt: statSync(index).mtime.toISOString() } };
      }
      if (!ctx.env.isProduction) {
        return { status: "HEALTHY", message: "Работает в режиме разработки (раздаёт Vite)", details: {} };
      }
      return { status: "DOWN", message: "Не работает: сборка панели не найдена, API её не раздаёт", details: {} };
    });

  const site = (heartbeats: Map<string, HeartbeatRow>) =>
    probe("site", async () => {
      const hb = heartbeats.get("site");
      const live = liveness(hb, "Сайт");
      const base = ctx.env.SITE_HEALTH_URL ?? ctx.env.SITE_PUBLIC_URL ?? "http://127.0.0.1:3100";
      let http: { ok: boolean; code: number | null; error: string | null; url: string } | null = null;
      if (base) {
        const url = new URL("/auth/login", base).toString();
        try {
          const res = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(5_000) });
          http = { ok: res.status < 500, code: res.status, error: null, url };
        } catch (err) {
          http = { ok: false, code: null, error: err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err), url };
        }
      }
      const siteDetails = hb?.details ?? {};
      const errors = Number(siteDetails.errors15m ?? 0);
      const lastError = siteDetails.lastError as { message?: string; path?: string } | null | undefined;
      const details = { ...(live.known ? live.base : {}), ...siteDetails, url: http?.url ?? null, httpStatus: http?.code ?? null, httpError: http?.error ?? null };

      const configured = Boolean(ctx.env.SITE_HEALTH_URL || ctx.env.SITE_PUBLIC_URL);
      if (http && http.code !== null && http.code >= 500) {
        return { status: "ERROR", message: `Ошибка на сайте: страница входа отвечает ${http.code}`, details };
      }
      if (http && !http.ok) {
        if (configured) {
          return { status: "DOWN", message: `Не работает: сайт не отвечает по адресу ${new URL(http.url).host} (${http.error})`, details };
        }
        if (live.known && !live.alive) return { status: "DOWN", message: `Не работает: ${live.message.toLowerCase()}`, details };
      }
      if (live.known && !live.alive && !http?.ok) return { status: "DOWN", message: `Не работает: ${live.message.toLowerCase()}`, details };
      if (errors > 0) {
        return {
          status: "ERROR",
          message: `Ошибки на сайте за 15 минут: ${errors}${lastError?.message ? ` — ${lastError.path ?? ""} ${lastError.message}`.slice(0, 220) : ""}`,
          details,
        };
      }
      if (live.alive || http?.ok) {
        const note = !live.known ? " (сигнал «я жив» не приходит — обновите сайт)" : live.alive ? "" : ` (сигнал: ${live.message.toLowerCase()})`;
        return { status: "HEALTHY", message: `Работает${note}`, details };
      }
      return {
        status: "UNKNOWN",
        message: `Нет данных: сайт не присылает сигнал «я жив» и не отвечает на ${new URL(http?.url ?? base).host}. Если сайт работает на другом адресе, задайте SITE_HEALTH_URL`,
        details,
      };
    });

  // Живость процесса.
  app.get("/api/live", async () => ({ status: "HEALTHY" as const }));

  // Готовность принимать запросы.
  app.get("/api/ready", async (_request, reply) => {
    const db = await database();
    if (db.status === "DOWN") return reply.code(503).send({ status: db.status });
    return { status: db.status };
  });

  // Диагностика для разработчика.
  app.get(
    "/api/system/health",
    { preHandler: guards.requireDeveloper },
    async () => {
      const heartbeats = await readHeartbeats(ctx.prisma).catch(() => new Map<string, HeartbeatRow>());
      const components = await Promise.all([
        api(),
        database(),
        queue(),
        worker(heartbeats),
        bot(heartbeats),
        parser(heartbeats),
        web(),
        site(heartbeats),
      ]);

      return {
        status: worst(components),
        checkedAt: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        components,
      };
    },
  );
}
