import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AccessRole } from "@court/core";
import type { AppContext } from "./context";

// Журнал действий.
export interface AuditInput {
  serverId: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  summary: string;
  before?: unknown;
  after?: unknown;
  db?: Pick<AppContext["prisma"], "auditLog">;
}

export async function audit(
  ctx: AppContext,
  request: FastifyRequest,
  input: AuditInput,
): Promise<void> {
  const user = request.currentUser;
  if (!user) return;

  request.auditWritten = true;

  const data = {
    serverId: input.serverId,
    actorId: user.userId,
    action: input.action,
    entity: input.entity,
    entityId: input.entityId ?? null,
    summary: input.summary,
    actorRole: request.accessRole ?? (user.isDeveloper ? "DEVELOPER" : null),
    origin: "panel",
    before: toJson(input.before),
    after: toJson(input.after),
    ipAddress: clientIp(request),
  };
  if (input.db) {
    await input.db.auditLog.create({ data });
    return;
  }

  try {
    await ctx.prisma.auditLog.create({
      data: {
        serverId: input.serverId,
        actorId: user.userId,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        summary: input.summary,
        actorRole: request.accessRole ?? (user.isDeveloper ? "DEVELOPER" : null),
        origin: "panel",
        before: toJson(input.before),
        after: toJson(input.after),
        ipAddress: clientIp(request),
      },
    });
  } catch (err) {
    ctx.logger.warn(
      { action: input.action, err: String(err) },
      "Не удалось записать действие в журнал",
    );
  }
}

const toJson = (value: unknown) =>
  value === undefined || value === null
    ? undefined
    : (JSON.parse(JSON.stringify(value)) as never);

function clientIp(request: FastifyRequest): string | null {
  return request.ip?.slice(0, 64) ?? null;
}

export const ROLE_LABEL_FOR_LOG: Record<AccessRole, string> = {
  DEVELOPER: "",
  LEADER: "Лидер",
  DEPUTY_LEADER: "Заместитель лидера",
};

// Запись каждого изменения в журнал.
export function registerAuditHook(app: FastifyInstance, ctx: AppContext): void {
  const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

  app.addHook("onResponse", async (request, reply) => {
    if (!MUTATING.has(request.method)) return;
    if (request.auditWritten) return;
    if (!request.currentUser) return;

    if (request.url.startsWith("/api/auth/")) return;
    if (NOT_AUDITED.some((prefix) => request.url.startsWith(prefix))) return;

    const failed = reply.statusCode >= 400;
    const route = request.routeOptions?.url ?? request.url;

    await audit(ctx, request, {
      serverId: request.serverId ?? null,
      action: `${request.method} ${route}`,
      entity: entityFromUrl(route),
      entityId: (request.params as { id?: string })?.id ?? null,
      summary: failed
        ? `${request.method} ${request.url} — отказ ${reply.statusCode}`
        : `${request.method} ${request.url}`,
      after: failed
        ? { status: reply.statusCode, body: sanitize(request.body) }
        : sanitize(request.body),
    });
  });
}

function entityFromUrl(url: string): string {
  const parts = url.split("/").filter((p) => p && !p.startsWith(":") && p !== "api");
  return parts.find((p) => p !== "servers") ?? "request";
}

const NOT_AUDITED = ["/api/render/", "/api/logs/client"];

const MAX_STRING = 500;
const BULKY = /^(data|content|bytes|image|file|base64|html|body)$/i;
const MAX_BODY_BYTES = 8_000;
const HIDDEN = /pass|secret|token|credential|cookie/i;

function clean(value: unknown, depth: number): unknown {
  if (typeof value === "string") return value.length > MAX_STRING ? `[текст, ${value.length} символов]` : value;
  if (!value || typeof value !== "object") return value;
  if (depth >= 4) return "[вложенные данные]";
  if (Array.isArray(value)) {
    const items = value.slice(0, 50).map((item) => clean(item, depth + 1));
    return value.length > 50 ? [...items, `[ещё ${value.length - 50}]`] : items;
  }
  const result: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (HIDDEN.test(key)) result[key] = "***";
    else if (BULKY.test(key) && typeof inner === "string") result[key] = `[${inner.length} символов]`;
    else result[key] = clean(inner, depth + 1);
  }
  return result;
}

// Тело запроса для журнала, без секретов.
export function sanitize(body: unknown): unknown {
  if (!body || typeof body !== "object") return null;
  const result = clean(body, 0) as Record<string, unknown>;
  const size = Buffer.byteLength(JSON.stringify(result));
  if (size <= MAX_BODY_BYTES) return result;
  return { truncated: true, bytes: size, fields: Object.keys(result).slice(0, 50) };
}

export function describeChanges(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown>,
  labels: Record<string, string>,
  format: Record<string, (value: unknown) => string> = {},
): string {
  const show = (key: string, value: unknown) => {
    if (format[key]) return format[key]!(value);
    if (value === null || value === undefined || value === "") return "—";
    if (typeof value === "boolean") return value ? "да" : "нет";
    if (Array.isArray(value)) return value.length ? value.join(", ") : "—";
    return String(value);
  };
  return Object.keys(after)
    .filter((key) => labels[key] && after[key] !== undefined && JSON.stringify(after[key]) !== JSON.stringify(before?.[key]))
    .map((key) => {
      const was = show(key, before?.[key]);
      const now = show(key, after[key]);
      return was.length + now.length > 160 ? `${labels[key]} изменено` : `${labels[key]}: ${was} → ${now}`;
    })
    .join(", ");
}
