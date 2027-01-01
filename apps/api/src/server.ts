import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { AppError } from "@court/shared";
import type { AppContext } from "./context";
import { createGuards } from "./middleware/rbac";
import { registerAuditHook } from "./audit";
import { registerTechLog } from "./tech-log";
import { registerOriginGuard } from "./middleware/origin";
import { registerRateLimit } from "./middleware/rate-limit";
import { registerWebStatic } from "./static";
import { registerAuthRoutes } from "./routes/auth.routes";
import { registerApprovalRoutes } from "./routes/approvals.routes";
import { registerCaseRoutes } from "./routes/cases.routes";
import { registerHealthRoutes } from "./health";
import { registerLoadRoutes } from "./load";
import { registerSessionRoutes } from "./routes/sessions.routes";
import { registerLogRoutes } from "./routes/logs.routes";
import { registerParserRoutes } from "./routes/parser.routes";
import { registerDocflowRoutes } from "./routes/docflow.routes";
import { registerChannelBindingRoutes, registerServerRoutes } from "./routes/servers.routes";
import { registerStaffRoutes } from "./routes/staff.routes";
import { registerStatsRoutes } from "./routes/stats.routes";
import { registerStatusRoutes } from "./routes/statuses.routes";
import { registerEconomyRoutes } from "./routes/economy.routes";
import { registerNotificationRoutes } from "./routes/notifications.routes";
import { registerSubmissionRoutes } from "./routes/submissions.routes";
import { registerPublicCalendarRoutes } from "./routes/public-calendar.routes";
import { registerAvatarRoutes } from "./avatars";
import { registerRecoveryRoutes } from "./routes/recovery.routes";
import { registerAppSettingsRoutes } from "./routes/app-settings.routes";
import { registerRenderRoutes } from "./routes/render.routes";
import { registerFormRoutes } from "./routes/forms.routes";

function errorContext(request: FastifyRequest, error: unknown, withStack = true): Record<string, unknown> {
  return {
    type: error instanceof Error ? error.constructor.name : typeof error,
    message: error instanceof Error ? error.message : String(error),
    stack: withStack && error instanceof Error ? error.stack : undefined,
    action: `${request.method} ${request.routeOptions?.url ?? request.url}`,
    url: request.url,
    userId: request.currentUser?.userId ?? null,
    username: request.currentUser?.username ?? null,
    role: request.accessRole ?? null,
    serverId: request.serverId ?? null,
    ip: request.ip,
  };
}

// Ограничение записи отказов в журнал.
export function createRefusalThrottle(windowMs = 60_000, maxKeys = 5_000) {
  const seen = new Map<string, { until: number; repeated: number }>();
  return (key: string, now = Date.now()): { write: boolean; repeated: number } => {
    const entry = seen.get(key);
    if (entry && entry.until > now) {
      entry.repeated += 1;
      return { write: false, repeated: 0 };
    }
    const repeated = entry?.repeated ?? 0;
    seen.delete(key);
    seen.set(key, { until: now + windowMs, repeated: 0 });
    if (seen.size > maxKeys) {
      for (const [k, v] of seen) if (v.until <= now) seen.delete(k);
      for (const k of seen.keys()) {
        if (seen.size <= maxKeys) break;
        seen.delete(k);
      }
    }
    return { write: true, repeated };
  };
}

// Доверенные прокси.
function trustProxyOption(raw: string | undefined): boolean | string {
  const value = raw?.trim();
  if (!value) return "loopback,linklocal,uniquelocal";
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}

// Заголовки безопасности.
const PANEL_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://cdn.discordapp.com https://media.discordapp.net",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

function registerSecurityHeaders(app: FastifyInstance, ctx: AppContext): void {
  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    reply.header("Cross-Origin-Opener-Policy", "same-origin");
    if (ctx.env.sessionCookie?.secure) reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

    const type = String(reply.getHeader("content-type") ?? "");
    if (type.startsWith("text/html")) {
      reply.header("Content-Security-Policy", PANEL_CSP);
    } else if (request.url.startsWith("/api/") && !reply.hasHeader("cache-control")) {
      reply.header("Cache-Control", "no-store");
    }
    return payload;
  });
}

export async function buildServer(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, trustProxy: trustProxyOption(ctx.env.TRUST_PROXY) });

  await app.register(cors, {
    origin: ctx.env.corsOrigins.length > 0 ? ctx.env.corsOrigins : [ctx.env.PUBLIC_WEB_URL],
    credentials: true,
  });

  await app.register(cookie, { secret: ctx.env.SESSION_SECRET });

  registerRateLimit(app);
  registerOriginGuard(app, ctx.env);
  registerSecurityHeaders(app, ctx);

  const refusal = createRefusalThrottle();
  const shouldJournal = (request: FastifyRequest, status: number): { write: boolean; repeated: number } => {
    if (!request.currentUser) return { write: false, repeated: 0 };
    return refusal(`${request.currentUser.userId}|${request.method} ${request.routeOptions?.url ?? request.url}|${status}`);
  };

  app.setErrorHandler((error, request, reply) => {
    request.errorJournaled = true;
    if (error instanceof ZodError) {
      const journal = shouldJournal(request, 400);
      if (journal.write) {
        ctx.journal.warn("Отклонено по валидации", {
          ...errorContext(request, error, false),
          fields: error.issues.map((i) => i.path.join(".")),
          ...(journal.repeated ? { repeated: journal.repeated } : {}),
        });
      }

      return reply.code(400).send({
        error: "VALIDATION_ERROR",
        message: "Некорректные данные запроса",
        details: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }

    if (error instanceof AppError) {
      if (error.statusCode >= 500) {
        ctx.logger.error({ err: error.message, url: request.url }, "Ошибка приложения");
        ctx.journal.error("Ошибка приложения", errorContext(request, error));
      } else {
        const journal = shouldJournal(request, error.statusCode);
        if (journal.write) {
          const quiet = error.statusCode === 404 && request.method === "GET";
          ctx.journal[quiet ? "info" : "warn"](quiet ? "Запрошенная запись не найдена" : "Запрос отклонён", {
            ...errorContext(request, error, false),
            code: error.code,
            status: error.statusCode,
            ...(journal.repeated ? { repeated: journal.repeated } : {}),
          });
        }
      }
      return reply.code(error.statusCode).send({
        error: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      });
    }

    const prismaCode = (error as { code?: unknown } | null)?.code;
    const codes = databaseErrorCodes(error);
    const text = error instanceof Error ? error.message : String(error);
    if (codes.has("P2023") || codes.has("22P02")) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: "Некорректный идентификатор" });
    }

    if (isSchemaOutdated(codes)) {
      ctx.logger.error({ err: text, url: request.url }, "Схема базы данных устарела");
      ctx.journal.error("Схема базы данных устарела", errorContext(request, error));
      return reply.code(503).send({
        error: "DATABASE_NOT_MIGRATED",
        message: "База данных не обновлена: выполните npm run db:migrate и перезапустите API",
      });
    }

    if (prismaCode === "P2002" || prismaCode === "P2025") {
      const conflict = prismaCode === "P2002";
      const journal = shouldJournal(request, conflict ? 409 : 404);
      if (journal.write) {
        ctx.journal.warn("Запрос отклонён базой", {
          ...errorContext(request, error, false),
          code: prismaCode,
          ...(journal.repeated ? { repeated: journal.repeated } : {}),
        });
      }
      return reply.code(conflict ? 409 : 404).send({
        error: conflict ? "CONFLICT" : "NOT_FOUND",
        message: conflict ? "Такая запись уже существует" : "Запись не найдена",
      });
    }

    const details = error instanceof Error ? { err: error.message, stack: error.stack } : { err: String(error) };
    ctx.logger.error({ ...details, url: request.url }, "Необработанная ошибка");
    ctx.journal.error("Необработанная ошибка", errorContext(request, error));
    return reply.code(500).send({ error: "INTERNAL", message: "Внутренняя ошибка сервера" });
  });

  app.get("/api/health", async () => ({ ok: true }));

  registerAuditHook(app, ctx);
  registerTechLog(app, ctx, createRefusalThrottle());

  const guards = createGuards(ctx);

  registerAuthRoutes(app, ctx, guards);
  registerSessionRoutes(app, ctx, guards);
  registerDocflowRoutes(app, ctx, guards);
  registerStaffRoutes(app, ctx, guards);
  registerCaseRoutes(app, ctx, guards);
  registerApprovalRoutes(app, ctx, guards);
  registerStatsRoutes(app, ctx, guards);
  registerStatusRoutes(app, ctx, guards);
  registerEconomyRoutes(app, ctx, guards);
  registerParserRoutes(app, ctx, guards);
  registerServerRoutes(app, ctx, guards);
  registerChannelBindingRoutes(app, ctx, guards);
  registerLogRoutes(app, ctx, guards);
  registerHealthRoutes(app, ctx, guards);
  registerLoadRoutes(app, ctx, guards);
  registerNotificationRoutes(app, ctx, guards);
  registerSubmissionRoutes(app, ctx, guards);
  registerRecoveryRoutes(app, ctx, guards);
  registerAppSettingsRoutes(app, ctx, guards);
  registerRenderRoutes(app, ctx, guards);
  registerFormRoutes(app, ctx, guards);
  registerPublicCalendarRoutes(app, ctx);
  registerAvatarRoutes(app, ctx, guards);

  await registerWebStatic(app, ctx.logger, ctx.env.isProduction);

  return app;
}

// Коды ошибок базы.
export function databaseErrorCodes(error: unknown): Set<string> {
  const codes = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value) codes.add(value);
  };
  const err = error as {
    code?: unknown;
    meta?: { code?: unknown; driverAdapterError?: { cause?: { originalCode?: unknown; code?: unknown } } };
    cause?: { code?: unknown; originalCode?: unknown };
  } | null;
  add(err?.code);
  add(err?.meta?.code);
  add(err?.meta?.driverAdapterError?.cause?.originalCode);
  add(err?.meta?.driverAdapterError?.cause?.code);
  add(err?.cause?.code);
  add(err?.cause?.originalCode);
  return codes;
}

export const isSchemaOutdated = (codes: Set<string>): boolean =>
  ["P2021", "P2022", "42P01", "42703", "3F000"].some((code) => codes.has(code));
