import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Prisma } from "@court/db";
import { AppError } from "@court/shared";
import type { AppContext } from "../context";
import { avatarRef } from "../avatars";
import { SCOPES, type Guards } from "../middleware/rbac";
import { RESTORABLE_ACTIONS, describeDevRestore, describeRestore, restoreDevEntry, restoreFromAudit } from "../audit-restore";
import { audit } from "../audit";
import { JOURNAL_COUNT_LIMIT, JOURNAL_KINDS, JOURNAL_STATUSES, buildJournalQuery, redactSecrets, type JournalRow } from "../tech-journal";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const journalQuery = z.object({
  id: z.string().trim().max(100).optional(),
  user: z.string().trim().max(100).optional(),
  kind: z.enum(JOURNAL_KINDS).optional(),
  status: z.enum(JOURNAL_STATUSES).optional(),
  order: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
});

// Пользователь, которого затронула запись аудита: для кликабельного профиля в тексте.
async function auditSubjects(ctx: AppContext, items: { id: string; entity: string; entityId: string | null }[]) {
  const idsOf = (entity: string) => [...new Set(items.flatMap((item) => (item.entity === entity && item.entityId && UUID.test(item.entityId) ? [item.entityId] : [])))];
  const userIds = idsOf("permission");
  const memberIds = idsOf("member");
  const select = { id: true, username: true, globalName: true, discordUserId: true, avatarUrl: true, isLocalOnly: true } as const;
  const [users, members] = await Promise.all([
    userIds.length ? ctx.prisma.user.findMany({ where: { id: { in: userIds } }, select }) : [],
    memberIds.length ? ctx.prisma.serverMember.findMany({ where: { id: { in: memberIds } }, select: { id: true, user: { select } } }) : [],
  ]);
  const view = (user: (typeof users)[number]) => ({
    username: user.username,
    globalName: user.globalName,
    discordUserId: user.discordUserId,
    avatarUrl: avatarRef(user),
    isLocalOnly: user.isLocalOnly,
  });
  const byUser = new Map(users.map((user) => [user.id, view(user)]));
  const byMember = new Map(members.map((member) => [member.id, view(member.user)]));
  return (item: { entity: string; entityId: string | null }) => {
    if (!item.entityId) return null;
    if (item.entity === "permission") return byUser.get(item.entityId) ?? null;
    return item.entity === "member" ? (byMember.get(item.entityId) ?? null) : null;
  };
}

const logsQuery = z.object({
  level: z.enum(["debug", "info", "warn", "error"]).optional(),
  source: z.string().max(50).optional(),
  serverId: z.uuid().optional(),
  search: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(200).default(50),
});

const clientErrorBody = z.object({
  message: z.string().min(1).max(500),
  componentStack: z.string().max(5_000).optional(),
  url: z.string().max(500).optional(),
});

const devAuditQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(200).default(50),
  serverId: z.uuid().optional(),
  action: z.string().max(120).optional(),
  origin: z.enum(["panel", "bot"]).optional(),
  actor: z.string().max(200).optional(),
  search: z.string().max(200).optional(),
  category: z.enum(["create", "update", "delete", "restore"]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const TECHNICAL_ONLY: Prisma.AuditLogWhereInput = {
  AND: [{ NOT: { action: { contains: "/api/" } } }, { NOT: { action: "BOT_INTERACTION" } }],
};

const HIDDEN_ACTIONS = [
  "SITE_DOCUMENT_CREATED",
  "SITE_WARRANT_ISSUED",
  "SITE_SIGNATURE_UPLOADED",
  "SITE_SIGNATURE_REMOVED",
  "FORM_RESPONSE_DELETED",
  "FORM_FIELDS_UPDATED",
  "SITE_DOCUMENT_UPDATED",
  "SITE_WARRANT_EXPIRED",
  "ECONOMY_CLAIM_REVERSED",
  "submission.create",
];

const DEV_ONLY_PREFIXES = ["PARSER_"];

const DEV_TRACE_ACTIONS = new Set(["AUDIT_ENTRY_DELETED", "AUDIT_ENTRY_EDITED", "AUDIT_ENTRY_RESTORED"]);

const PANEL_VISIBLE: Prisma.AuditLogWhereInput = {
  AND: [
    ...(TECHNICAL_ONLY.AND as Prisma.AuditLogWhereInput[]),
    { action: { notIn: HIDDEN_ACTIONS } },
    ...DEV_ONLY_PREFIXES.map((prefix) => ({ NOT: { action: { startsWith: prefix } } })),
  ],
};

const auditQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(200).default(50),
  action: z.string().max(60).optional(),
  actorId: z.uuid().optional(),
  actor: z.string().max(200).optional(),
  search: z.string().max(200).optional(),
  category: z.enum(["create", "update", "delete", "restore"]).optional(),
  entity: z.string().max(60).optional(),
  entityId: z.string().max(200).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  status: z.enum(["restorable", "restored"]).optional(),
  reversible: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
});

const CATEGORY_SUFFIXES = {
  create: ["_CREATED", "_ADDED", "_GRANTED", "_BOUND", "_PUBLISHED", "_ASSIGNED"],
  delete: ["_DELETED", "_REVOKED", "_CLEARED", "_REMOVED", ".delete"],
  restore: ["_RESTORED", "_UNDELETED"],
} as const;

function devCategoryWhere(category: "create" | "update" | "delete" | "restore"): Prisma.AuditLogWhereInput {
  const methods = ["GET ", "POST ", "PUT ", "PATCH ", "DELETE "];
  const own = { create: ["POST "], update: ["PATCH ", "PUT "], delete: ["DELETE "], restore: [] as string[] }[category];
  return {
    OR: [
      { AND: [categoryWhere(category), ...methods.map((m) => ({ NOT: { action: { startsWith: m } } }))] },
      ...own.map((m) => ({ action: { startsWith: m } })),
    ],
  };
}

function categoryWhere(category: "create" | "update" | "delete" | "restore"): Prisma.AuditLogWhereInput {
  const unpublished = { action: { endsWith: "_UNPUBLISHED" } };
  if (category === "update") {
    const all = [...CATEGORY_SUFFIXES.create, ...CATEGORY_SUFFIXES.delete, ...CATEGORY_SUFFIXES.restore];
    return { OR: [{ AND: all.map((suffix) => ({ NOT: { action: { endsWith: suffix } } })) }, unpublished] };
  }
  const own: Prisma.AuditLogWhereInput = { OR: CATEGORY_SUFFIXES[category].map((suffix) => ({ action: { endsWith: suffix } })) };
  return category === "create" ? { AND: [own, { NOT: unpublished }] } : own;
}

// Журналы.
export function registerLogRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  app.get("/api/logs", { preHandler: guards.requireDeveloper }, async (request) => {
    const query = logsQuery.parse(request.query);

    const where: Prisma.SystemLogWhereInput = {
      ...(query.level ? { level: query.level } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(query.serverId ? { serverId: query.serverId } : {}),
      ...(query.search ? { message: { contains: query.search, mode: "insensitive" as const } } : {}),
    };

    const [total, items] = await Promise.all([
      ctx.prisma.systemLog.count({ where }),
      ctx.prisma.systemLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
      }),
    ]);

    return { total, page: query.page, perPage: query.perPage, items };
  });

  app.get("/api/logs/sources", { preHandler: guards.requireDeveloper }, async () => {
    const rows = await ctx.prisma.systemLog.findMany({
      distinct: ["source"],
      select: { source: true },
      take: 50,
    });
    return rows.map((r) => r.source);
  });

  app.delete("/api/logs", { preHandler: guards.requireDeveloper }, async (request) => {
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(
      request.query,
    );

    const result = await ctx.prisma.systemLog.deleteMany({
      where: { createdAt: { lte: new Date(Date.now() - days * 86_400_000) } },
    });

    await audit(ctx, request, {
      serverId: null,
      action: "SYSTEM_LOGS_CLEARED",
      entity: "system_log",
      summary: `Очищен системный журнал старше ${days} дн.: удалено записей ${result.count}`,
      after: { days, deleted: result.count },
    });

    return { ok: true, deleted: result.count };
  });

  // Журнал действий сервера.
  app.get(
    "/api/servers/:serverId/audit",
    { preHandler: guards.requireServerAccess(SCOPES.auditView) },
    async (request) => {
      const query = auditQuery.parse(request.query);
      const serverId = request.serverId!;

      const restoredIds =
        query.status
          ? (
              await ctx.prisma.$queryRaw<{ id: string }[]>`
                SELECT DISTINCT "after"->>'revertOf' AS "id" FROM "audit_logs"
                 WHERE "server_id" = ${serverId}::uuid AND "after"->>'revertOf' IS NOT NULL`
            ).map((row) => row.id)
          : [];
      const revertIds = (
        await ctx.prisma.$queryRaw<{ id: string }[]>`
          SELECT "id"::text AS "id" FROM "audit_logs"
           WHERE "server_id" = ${serverId}::uuid AND "after"->>'revertOf' IS NOT NULL`
      ).map((row) => row.id);
      const restorableActions = Object.keys(RESTORABLE_ACTIONS);
      const extra: Prisma.AuditLogWhereInput[] = [
        ...(revertIds.length ? [{ id: { notIn: revertIds } }] : []),
        ...(query.category ? [categoryWhere(query.category)] : []),
        ...(query.entity ? [{ entity: query.entity }] : []),
        ...(query.entityId ? [{ entityId: query.entityId }] : []),
        ...(query.from || query.to ? [{ createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }] : []),
        ...(query.reversible ? [{ action: { in: restorableActions } }] : []),
        ...(query.status === "restored" ? [{ id: { in: restoredIds } }] : []),
        ...(query.status === "restorable" ? [{ action: { in: restorableActions }, id: { notIn: restoredIds } }] : []),
      ];

      const where: Prisma.AuditLogWhereInput = {
        AND: [...(PANEL_VISIBLE.AND as Prisma.AuditLogWhereInput[]), ...extra],
        serverId,
        ...(query.action ? { action: query.action } : {}),
        ...(query.actorId ? { actorId: query.actorId } : {}),
        ...(query.actor
          ? {
              actor: {
                OR: [
                  { username: { contains: query.actor, mode: "insensitive" as const } },
                  { globalName: { contains: query.actor, mode: "insensitive" as const } },
                  { discordUserId: { contains: query.actor } },
                ],
              },
            }
          : {}),
        ...(query.search
          ? { summary: { contains: query.search, mode: "insensitive" as const } }
          : {}),
      };

      const [total, items] = await Promise.all([
        ctx.prisma.auditLog.count({ where }),
        ctx.prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (query.page - 1) * query.perPage,
          take: query.perPage,
          select: {
            id: true,
            action: true,
            entity: true,
            entityId: true,
            summary: true,
            actorRole: true,
            origin: true,
            before: true,
            after: true,
            createdAt: true,
            editedAt: true,
            actor: { select: { username: true, globalName: true, discordUserId: true, avatarUrl: true } },
          },
        }),
      ]);

      const restore = await describeRestore(ctx, serverId, items);
      const subjectOf = await auditSubjects(ctx, items);
      return {
        total,
        page: query.page,
        perPage: query.perPage,
        items: items.map((item) => ({ ...item, actor: item.actor && { ...item.actor, avatarUrl: avatarRef(item.actor) }, subject: subjectOf(item), restore: restore.get(item.id) ?? null })),
      };
    },
  );

  app.get(
    "/api/servers/:serverId/audit/:id",
    { preHandler: guards.requireServerAccess(SCOPES.auditView) },
    async (request) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const serverId = request.serverId!;
      const item = await ctx.prisma.auditLog.findFirst({
        where: { ...PANEL_VISIBLE, id, serverId },
        select: {
          id: true,
          action: true,
          entity: true,
          entityId: true,
          summary: true,
          actorRole: true,
          origin: true,
          before: true,
          after: true,
          createdAt: true,
          editedAt: true,
          actor: { select: { username: true, globalName: true, discordUserId: true, avatarUrl: true } },
        },
      });
      if (!item) throw new AppError("Событие не найдено", "NOT_FOUND", 404);
      const restore = await describeRestore(ctx, serverId, [item]);
      return { ...item, restore: restore.get(item.id) ?? null };
    },
  );

  app.get(
    "/api/servers/:serverId/audit/entities",
    { preHandler: guards.requireServerAccess(SCOPES.auditView) },
    async (request) => {
      const rows = await ctx.prisma.auditLog.findMany({
        where: { ...PANEL_VISIBLE, serverId: request.serverId! },
        distinct: ["entity"],
        select: { entity: true },
        take: 100,
      });
      return rows.map((r) => r.entity);
    },
  );

  app.get(
    "/api/servers/:serverId/audit/actors",
    { preHandler: guards.requireServerAccess(SCOPES.auditView) },
    async (request) => {
      const rows = await ctx.prisma.auditLog.findMany({
        where: { ...PANEL_VISIBLE, serverId: request.serverId!, actorId: { not: null } },
        distinct: ["actorId"],
        select: { actor: { select: { id: true, username: true, globalName: true } } },
        take: 300,
      });
      return rows.flatMap((r) => (r.actor ? [r.actor] : []));
    },
  );

  // Восстановление из журнала.
  app.post(
    "/api/servers/:serverId/audit/:id/restore",
    { preHandler: guards.requireServerAccess(SCOPES.auditRestore) },
    async (request, reply) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const result = await restoreFromAudit(ctx, guards, request, reply, id);
      return { ok: true, ...result };
    },
  );

  app.get(
    "/api/servers/:serverId/audit/actions",
    { preHandler: guards.requireServerAccess(SCOPES.auditView) },
    async (request) => {
      const rows = await ctx.prisma.auditLog.findMany({
        where: { ...PANEL_VISIBLE, serverId: request.serverId! },
        distinct: ["action"],
        select: { action: true },
        take: 100,
      });
      return rows.map((r) => r.action);
    },
  );

  // Технический журнал: краткий список.
  app.get("/api/dev/journal", { preHandler: guards.requireDeveloper }, async (request) => {
    const query = journalQuery.parse(request.query);
    const empty = { total: 0, capped: false, page: query.page, perPage: query.perPage, items: [] };

    let people: { userIds: string[]; discordIds: string[] } | null = null;
    if (query.user) {
      const found = await ctx.prisma.user.findMany({
        where: {
          OR: [
            { username: { contains: query.user, mode: "insensitive" } },
            { globalName: { contains: query.user, mode: "insensitive" } },
            { discordUserId: { contains: query.user } },
            ...(UUID.test(query.user) ? [{ id: query.user }] : []),
          ],
        },
        select: { id: true, discordUserId: true },
        take: 200,
      });
      if (!found.length) return empty;
      people = { userIds: found.map((user) => user.id), discordIds: found.map((user) => user.discordUserId) };
    }

    const built = buildJournalQuery({
      ...(query.id ? { id: query.id } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(people ?? {}),
      order: query.order,
      page: query.page,
      perPage: query.perPage,
    });
    const [rows, counted] = await Promise.all([
      ctx.prisma.$queryRawUnsafe<JournalRow[]>(built.list, ...built.listParams),
      ctx.prisma.$queryRawUnsafe<{ total: number }[]>(built.count, ...built.countParams),
    ]);

    const userIds = [...new Set(rows.flatMap((row) => (row.userId && UUID.test(row.userId) ? [row.userId] : [])))];
    const discordIds = [...new Set(rows.flatMap((row) => (row.discordUserId ? [row.discordUserId] : [])))];
    const users = userIds.length || discordIds.length
      ? await ctx.prisma.user.findMany({
          where: { OR: [{ id: { in: userIds } }, { discordUserId: { in: discordIds } }] },
          select: { id: true, username: true, globalName: true, discordUserId: true, avatarUrl: true },
        })
      : [];
    const view = (user: (typeof users)[number]) => ({ username: user.username, globalName: user.globalName, discordUserId: user.discordUserId, avatarUrl: avatarRef(user) });
    const byId = new Map(users.map((user) => [user.id, view(user)]));
    const byDiscord = new Map(users.map((user) => [user.discordUserId, view(user)]));

    const total = counted[0]?.total ?? 0;
    return {
      total: Math.min(total, JOURNAL_COUNT_LIMIT),
      capped: total > JOURNAL_COUNT_LIMIT,
      page: query.page,
      perPage: query.perPage,
      items: rows.map(({ userId, discordUserId, ...row }) => ({
        ...row,
        message: typeof row.message === "string" ? redactSecrets(row.message) : null,
        user: (userId ? byId.get(userId) : undefined) ?? (discordUserId ? byDiscord.get(discordUserId) : undefined) ?? null,
      })),
    };
  });

  // Технический журнал: подробности одной записи.
  app.get("/api/dev/journal/:source/:id", { preHandler: guards.requireDeveloper }, async (request) => {
    const { source, id } = z.object({ source: z.enum(["audit", "system"]), id: z.uuid() }).parse(request.params);

    if (source === "system") {
      const row = await ctx.prisma.systemLog.findUnique({ where: { id } });
      if (!row) throw new AppError("Запись не найдена", "NOT_FOUND", 404);
      const context = (row.context ?? {}) as Record<string, unknown>;
      const serverId = row.serverId ?? (typeof context.serverId === "string" ? context.serverId : null);
      const server = serverId && UUID.test(serverId) ? await ctx.prisma.server.findUnique({ where: { id: serverId }, select: { name: true } }) : null;
      return {
        id: row.id,
        source,
        table: "admin.system_logs",
        description: redactSecrets(row.message),
        origin: row.source,
        serverId,
        serverName: server?.name ?? null,
        actorId: typeof context.userId === "string" ? context.userId : null,
        entityId: typeof context.entityId === "string" ? context.entityId : null,
        ipAddress: typeof context.ip === "string" ? context.ip : null,
        code: typeof context.action === "string" ? context.action : null,
        technical: redactSecrets(context),
        restore: null,
      };
    }

    const row = await ctx.prisma.auditLog.findUnique({ where: { id }, include: { server: { select: { name: true } } } });
    if (!row) throw new AppError("Запись не найдена", "NOT_FOUND", 404);
    const restore = row.serverId ? await describeRestore(ctx, row.serverId, [row]) : await describeDevRestore(ctx, [row]);
    return {
      id: row.id,
      source,
      table: "admin.audit_logs",
      description: redactSecrets(row.summary),
      origin: row.origin,
      serverId: row.serverId,
      serverName: row.server?.name ?? null,
      actorId: row.actorId,
      entityId: row.entityId,
      ipAddress: row.ipAddress,
      code: row.action,
      technical: redactSecrets({ ...(row.before ? { before: row.before } : {}), ...(row.after ? { after: row.after } : {}) }),
      restore: restore.get(row.id) ?? null,
    };
  });

  // Полный журнал разработчика.
  app.get("/api/dev/audit", { preHandler: guards.requireDeveloper }, async (request) => {
    const query = devAuditQuery.parse(request.query);
    const revertIds = (
      await ctx.prisma.$queryRaw<{ id: string }[]>`
        SELECT "id"::text AS "id" FROM "audit_logs" WHERE "after"->>'revertOf' IS NOT NULL`
    ).map((row) => row.id);

    const where: Prisma.AuditLogWhereInput = {
      ...(query.serverId ? { serverId: query.serverId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.origin ? { origin: query.origin } : {}),
      ...(query.actor
        ? {
            actor: {
              OR: [
                { username: { contains: query.actor, mode: "insensitive" as const } },
                { globalName: { contains: query.actor, mode: "insensitive" as const } },
                { discordUserId: { contains: query.actor } },
              ],
            },
          }
        : {}),
      ...(query.search ? { summary: { contains: query.search, mode: "insensitive" as const } } : {}),
      ...(query.from || query.to ? { createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } } : {}),
      ...(query.category ? { AND: [devCategoryWhere(query.category)] } : {}),
      ...(revertIds.length ? { id: { notIn: revertIds } } : {}),
    };

    const [total, items] = await Promise.all([
      ctx.prisma.auditLog.count({ where }),
      ctx.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
        include: {
          actor: { select: { username: true, globalName: true, discordUserId: true, avatarUrl: true } },
          server: { select: { id: true, name: true } },
        },
      }),
    ]);

    const restore = new Map<string, Awaited<ReturnType<typeof describeRestore>> extends Map<string, infer V> ? V : never>();
    const byServer = new Map<string, typeof items>();
    for (const item of items) if (item.serverId) byServer.set(item.serverId, [...(byServer.get(item.serverId) ?? []), item]);
    for (const [serverId, list] of byServer) {
      for (const [id, info] of await describeRestore(ctx, serverId, list)) restore.set(id, info);
    }
    for (const [id, info] of await describeDevRestore(ctx, items.filter((item) => !item.serverId))) restore.set(id, info);
    const subjectOf = await auditSubjects(ctx, items);

    return {
      total,
      page: query.page,
      perPage: query.perPage,
      items: items.map((item) => ({ ...item, actor: item.actor && { ...item.actor, avatarUrl: avatarRef(item.actor) }, subject: subjectOf(item), restore: restore.get(item.id) ?? null })),
    };
  });

  app.get("/api/dev/audit/actions", { preHandler: guards.requireDeveloper }, async () => {
    const rows = await ctx.prisma.auditLog.findMany({
      distinct: ["action"],
      select: { action: true },
      orderBy: { action: "asc" },
      take: 300,
    });
    return rows.map((r) => r.action);
  });

  // Удаление записи журнала.
  app.delete("/api/dev/audit/:id", { preHandler: guards.requireDeveloper }, async (request) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const row = await ctx.prisma.auditLog.findUnique({ where: { id } });
    if (!row) throw new AppError("Запись не найдена", "NOT_FOUND", 404);
    if (DEV_TRACE_ACTIONS.has(row.action)) {
      throw new AppError("След действий разработчика с журналом удалить нельзя", "FORBIDDEN", 403);
    }

    await ctx.prisma.$transaction(async (tx) => {
      await tx.auditLog.delete({ where: { id } });
      await audit(ctx, request, {
        serverId: null,
        action: "AUDIT_ENTRY_DELETED",
        entity: "audit",
        entityId: id,
        summary: `Удалена запись журнала «${row.summary ?? row.action}»`,
        before: { entry: row },
        db: tx,
      });
    });

    return { ok: true, message: "Запись удалена. Вернуть её можно из полного журнала" };
  });

  app.post("/api/dev/audit/:id/restore", { preHandler: guards.requireDeveloper }, async (request) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    return { ok: true, ...(await restoreDevEntry(ctx, request, id)) };
  });

  app.get(
    "/api/servers/:serverId/events",
    { preHandler: guards.requireServerAccess(SCOPES.casesView) },
    async (request) => {
      const query = auditQuery.parse(request.query);

      return ctx.prisma.caseEvent.findMany({
        where: { serverId: request.serverId! },
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
        include: { case: { select: { id: true, title: true } } },
      });
    },
  );

  // Ошибки интерфейса.
  app.post("/api/logs/client", { preHandler: guards.requireCourtMember }, async (request) => {
    const body = clientErrorBody.parse(request.body);

    ctx.journal.child("web").error("Сбой интерфейса", {
      userId: request.currentUser?.userId ?? null,
      message: body.message.slice(0, 500),
      componentStack: body.componentStack?.slice(0, 2_000) ?? null,
      url: body.url?.slice(0, 500) ?? null,
      userAgent: request.headers["user-agent"] ?? null,
    });

    return { ok: true };
  });
}

