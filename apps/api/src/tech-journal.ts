// Технический журнал разработчика: единое чтение двух таблиц без копирования записей.
export const JOURNAL_KINDS = ["create", "update", "delete", "restore", "request", "bot", "auth", "interface", "system"] as const;
export const JOURNAL_STATUSES = ["success", "warning", "error"] as const;
export const JOURNAL_COUNT_LIMIT = 10_000;

export type JournalKind = (typeof JOURNAL_KINDS)[number];
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];

export interface JournalFilters {
  id?: string;
  kind?: JournalKind;
  status?: JournalStatus;
  userIds?: string[];
  discordIds?: string[];
  order: "asc" | "desc";
  page: number;
  perPage: number;
}

export interface JournalRow {
  id: string;
  source: "audit" | "system";
  createdAt: Date;
  code: string;
  message: string | null;
  entity: string;
  entityId: string | null;
  userId: string | null;
  discordUserId: string | null;
  kind: JournalKind;
  status: JournalStatus;
}

const REQUEST_CODE = "'^(GET|POST|PUT|PATCH|DELETE) '";

const AUDIT_KIND = `CASE
  WHEN a."action" ~ ${REQUEST_CODE} THEN 'request'
  WHEN a."action" = 'BOT_INTERACTION' THEN 'bot'
  WHEN a."action" = 'MEMBER_RESTORED' THEN 'update'
  WHEN a."action" ~ '(_RESTORED|_UNDELETED)$' THEN 'restore'
  WHEN a."action" ~ '(_DELETED|_REVOKED|_CLEARED|_REMOVED|\\.delete)$' THEN 'delete'
  WHEN a."action" ~ '_UNPUBLISHED$' THEN 'update'
  WHEN a."action" ~ '(_CREATED|_ADDED|_GRANTED|_BOUND|_PUBLISHED|_ASSIGNED|_IMPORTED|\\.create)$' THEN 'create'
  ELSE 'update'
END`;

const AUDIT_STATUS = `CASE
  WHEN a."action" ~ ${REQUEST_CODE} AND a."summary" ~ 'отказ 5[0-9]{2}$' THEN 'error'
  WHEN a."action" ~ ${REQUEST_CODE} AND a."summary" ~ 'отказ 4[0-9]{2}$' THEN 'warning'
  ELSE 'success'
END`;

const SYSTEM_KIND = `CASE
  WHEN s."source" = 'web' THEN 'interface'
  WHEN s."context"->>'kind' = 'auth' OR s."message" IN ('Вход через Discord', 'Неудачная попытка входа') THEN 'auth'
  WHEN s."context"->>'action' ~ ${REQUEST_CODE} THEN 'request'
  ELSE 'system'
END`;

const SYSTEM_STATUS = `CASE
  WHEN s."level" = 'error' THEN 'error'
  WHEN s."level" = 'warn' OR s."context"->>'status' ~ '^[45][0-9]{2}$' THEN 'warning'
  ELSE 'success'
END`;

const JOURNAL = `(
  SELECT a."id"::text AS "id", 'audit' AS "source", a."created_at" AS "createdAt", a."action" AS "code", a."summary" AS "message",
         a."entity" AS "entity", a."entity_id" AS "entityId", a."actor_id"::text AS "userId", NULL::text AS "discordUserId",
         ${AUDIT_KIND} AS "kind", ${AUDIT_STATUS} AS "status"
    FROM "admin"."audit_logs" a
  UNION ALL
  SELECT s."id"::text, 'system', s."created_at", COALESCE(s."context"->>'action', s."source"), s."message",
         s."source", s."context"->>'entityId', s."context"->>'userId', s."context"->>'discordUserId',
         ${SYSTEM_KIND}, ${SYSTEM_STATUS}
    FROM "admin"."system_logs" s
) j`;

export function buildJournalQuery(filters: JournalFilters) {
  const params: unknown[] = [];
  const bind = (value: unknown) => `$${params.push(value)}`;
  const where: string[] = [];

  if (filters.id) {
    const id = filters.id.toLowerCase();
    where.push(`(starts_with(j."id", ${bind(id)}) OR lower(j."entityId") = ${bind(id)})`);
  }
  if (filters.kind) where.push(`j."kind" = ${bind(filters.kind)}`);
  if (filters.status) where.push(`j."status" = ${bind(filters.status)}`);
  if (filters.userIds) {
    where.push(`(j."userId" = ANY(${bind(filters.userIds)}::text[]) OR j."discordUserId" = ANY(${bind(filters.discordIds ?? [])}::text[]))`);
  }

  const condition = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const direction = filters.order === "asc" ? "ASC" : "DESC";
  const count = `SELECT count(*)::int AS "total" FROM (SELECT 1 FROM ${JOURNAL} ${condition} LIMIT ${JOURNAL_COUNT_LIMIT + 1}) c`;
  const countParams = [...params];
  const list = `SELECT j.* FROM ${JOURNAL} ${condition}
    ORDER BY j."createdAt" ${direction}, j."id" ${direction}
    LIMIT ${bind(filters.perPage)}::int OFFSET ${bind((filters.page - 1) * filters.perPage)}::int`;

  return { list, listParams: params, count, countParams };
}

const SECRET_KEY = /pass|secret|token|credential|cookie|authorization|api[-_]?key|webhook/i;
const WEBHOOK_URL = /https:\/\/(?:[\w-]+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\S+/gi;
const HIDDEN = "[скрыто]";

// Секреты убираем при чтении: старые записи в базе остаются как есть.
export function redactSecrets(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.replace(WEBHOOK_URL, HIDDEN);
  if (!value || typeof value !== "object" || depth > 12) return value;
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, inner]) => [key, SECRET_KEY.test(key) ? HIDDEN : redactSecrets(inner, depth + 1)]),
  );
}
