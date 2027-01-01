import type { FastifyInstance } from "fastify";
import type { AppContext } from "./context";

// Технические события запросов. Пишутся только в системный журнал и видны только в среде разработчика.
export const SLOW_REQUEST_MS = 3_000;

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const QUIET_ROUTES = ["/api/health", "/api/live", "/api/ready", "/api/logs/client"];

const AUTH_EVENTS: Record<string, string> = {
  "POST /api/auth/logout": "Выход из панели",
  "POST /api/auth/logout-all": "Выход со всех устройств",
  "DELETE /api/auth/sessions": "Завершены остальные сессии",
  "DELETE /api/auth/sessions/:id": "Завершена сессия",
};

export interface RequestFacts {
  method: string;
  route: string;
  status: number;
  durationMs: number;
  signedIn: boolean;
  errorJournaled: boolean;
}

export interface TechEvent {
  level: "info" | "warn" | "error";
  message: string;
  auth: boolean;
}

// Успешные чтения не пишем: журнал хранит только то, что помогает разобрать проблему.
export function classifyRequest(facts: RequestFacts): TechEvent | null {
  const { method, route, status } = facts;
  if (!route.startsWith("/api/") || QUIET_ROUTES.some((quiet) => route.startsWith(quiet))) return null;

  const authEvent = AUTH_EVENTS[`${method} ${route}`];
  if (authEvent && status < 400) return { level: "info", message: authEvent, auth: true };
  if (status === 429) return { level: "warn", message: "Превышен лимит запросов", auth: false };
  if (status >= 500) return facts.errorJournaled ? null : { level: "error", message: "Сервер ответил ошибкой", auth: false };
  if (status >= 400 && MUTATING.has(method) && !facts.signedIn && !route.startsWith("/api/auth/discord")) {
    return { level: "warn", message: "Отклонён запрос без входа", auth: false };
  }
  if (facts.durationMs >= SLOW_REQUEST_MS) return { level: "warn", message: "Медленный запрос", auth: false };
  return null;
}

type Throttle = (key: string) => { write: boolean; repeated: number };

export function registerTechLog(app: FastifyInstance, ctx: AppContext, throttle: Throttle): void {
  app.addHook("onResponse", async (request, reply) => {
    const route = request.routeOptions?.url;
    if (!route) return;

    const user = request.currentUser;
    const durationMs = Math.round(reply.elapsedTime);
    const event = classifyRequest({
      method: request.method,
      route,
      status: reply.statusCode,
      durationMs,
      signedIn: Boolean(user),
      errorJournaled: Boolean(request.errorJournaled),
    });
    if (!event) return;

    const gate = event.auth ? { write: true, repeated: 0 } : throttle(`${event.message}|${user?.userId ?? request.ip}|${request.method} ${route}|${reply.statusCode}`);
    if (!gate.write) return;

    ctx.journal[event.level](event.message, {
      ...(event.auth ? { kind: "auth" } : {}),
      action: `${request.method} ${route}`,
      status: reply.statusCode,
      durationMs,
      userId: user?.userId ?? request.sessionUserId ?? null,
      username: user?.username ?? null,
      serverId: request.serverId ?? null,
      entityId: (request.params as { id?: string } | undefined)?.id ?? null,
      ip: request.ip,
      ...(gate.repeated ? { repeated: gate.repeated } : {}),
    });
  });
}
