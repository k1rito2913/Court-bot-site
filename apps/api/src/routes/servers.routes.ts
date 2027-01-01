import type { FastifyInstance } from "fastify";
import { AppError, NotFoundError } from "@court/shared";
import {
  CHANNEL_BINDING,
  WEBHOOK_EVENTS,
  DEPUTY_PERMISSION_LABELS,
  ENVIRONMENT_LABEL_KEY,
  ENVIRONMENT_LABEL_MAX,
  ROLE_BINDING,
  ROLE_LABELS,
  canGrantRole,
  canManageAccess,
  deputyPermissionsOf,
  environmentLabelOf,
  environmentLabels,
  plainExtraScopes,
  type AccessRole,
  type DeputyPermission,
} from "@court/core";
import { z } from "zod";
import { NOTIFICATION_EVENT_TYPES, grantAccess, grantAccessReplacingLeader, releaseAwaitingNotifications, revokeAccess } from "@court/db";
import type { AppContext } from "../context";
import { avatarRef } from "../avatars";
import { audit, describeChanges } from "../audit";
import { SCOPES, type Guards } from "../middleware/rbac";
import { captureRows } from "../snapshots";
import {
  channelBindingBody,
  deputyPermissionsBody,
  notificationSettingBody,
  permissionBody,
  roleBindingBody,
  serverSettingsBody,
} from "../schemas";

async function channelTitle(ctx: AppContext, serverId: string, channelId: string): Promise<string> {
  try {
    const server = await ctx.prisma.server.findUnique({ where: { id: serverId }, select: { discordGuildId: true } });
    const directory = server ? await ctx.discord.directory(server.discordGuildId) : null;
    const channel = directory?.channels.find((c) => c.id === channelId);
    return channel ? `#${channel.name}` : `канал ${channelId}`;
  } catch {
    return `канал ${channelId}`;
  }
}

async function discordNames(ctx: AppContext, serverId: string) {
  try {
    const server = await ctx.prisma.server.findUnique({ where: { id: serverId }, select: { discordGuildId: true } });
    const directory = server ? await ctx.discord.directory(server.discordGuildId) : null;
    return {
      channel: (id: string) => {
        const found = directory?.channels.find((c) => c.id === id) ?? directory?.categories.find((c) => c.id === id);
        return found ? `#${found.name}` : `канал ${id}`;
      },
      role: (id: string) => {
        const found = directory?.roles.find((r) => r.id === id);
        return found ? `@${found.name}` : `роль ${id}`;
      },
    };
  } catch {
    return { channel: (id: string) => `канал ${id}`, role: (id: string) => `роль ${id}` };
  }
}

const PROFILE_CONCURRENCY = 5;

async function mapLimited<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await worker(item);
    }
  });
  await Promise.all(lanes);
}

const EVENT_LABEL: Record<string, string> = {
  CASE_CREATED: "Новое обращение",
  CASE_MESSAGE: "Новое сообщение по обращению",
  JUDGE_ASSIGNED: "Назначение судьи на обращение",
  SECRETARY_ASSIGNED: "Назначение секретаря",
  COLLEGIAL_JUDGE_ASSIGNED: "Добавление судьи в коллегию",
  HEARING_SCHEDULED: "Назначение судебного заседания",
  CASE_STALE: "Нет движения по обращению",
  DEADLINE_SOON: "Истекает срок ответа",
  DEADLINE_OVERDUE: "Просрочен срок ответа",
  PARSER_ERROR: "Ошибка парсера",
  PARSER_RECOVERED: "Восстановление парсера",
};

const ROLE_BINDING_LABEL: Record<string, string> = {
  chairman: "ПВС",
  deputy_chairman: "ЗПВС",
  decisions: "Кого тегать в канале решений",
  hearing_guards: "Кого звать на заседание",
};

const BINDING_LABEL: Record<string, string> = {
  staff_board: "Состав суда",
  workload_board: "Занятость",
  approvals: "Подтверждение решений",
  decisions: "Принятые решения",
  case_cards: "Карточки обращений",
};

// Серверы и настройки.
export function registerServerRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const settings = { preHandler: guards.requireServerAccess(SCOPES.settingsManage) };
  const access = { preHandler: guards.requireServerAccess(SCOPES.accessManage) };
  const accessView = { preHandler: guards.requireServerAccess([SCOPES.settingsManage, SCOPES.accessManage]) };

  app.get("/api/servers", { preHandler: guards.requireDeveloper }, async () => {
    const servers = await ctx.prisma.server.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" },
      include: {
        _count: { select: { cases: true, members: true, parserConfigs: true } },
      },
    });

    const labels = environmentLabels(servers);
    return servers.map((s) => ({
      id: s.id,
      discordGuildId: s.discordGuildId,
      name: s.name,
      label: labels.get(s.id) ?? s.name,
      customLabel: environmentLabelOf(s.settings),
      iconUrl: s.iconUrl,
      isActive: s.isActive,
      joinedAt: s.joinedAt,
      defaultDeadlineHours: s.defaultDeadlineHours,
      counts: s._count,
    }));
  });

  const labelBody = z.object({
    label: z
      .string()
      .trim()
      .max(ENVIRONMENT_LABEL_MAX, `Название — не длиннее ${ENVIRONMENT_LABEL_MAX} символов`),
  });

  app.put("/api/dev/servers/:id/label", { preHandler: guards.requireDeveloper }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const label = labelBody.parse(request.body).label.replace(/\s+/g, " ") || null;

    const servers = await ctx.prisma.server.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, settings: true },
    });
    const server = servers.find((s) => s.id === id);
    if (!server) throw new NotFoundError("Окружение", id);

    if (label) {
      const taken = servers.some((s) => s.id !== id && environmentLabelOf(s.settings)?.toLocaleLowerCase("ru") === label.toLocaleLowerCase("ru"));
      if (taken) throw new AppError("Такое название уже у другого окружения", "ENVIRONMENT_LABEL_TAKEN", 409);
    }

    const before = environmentLabels(servers).get(id) ?? null;
    if (label) {
      await ctx.prisma.$executeRaw`UPDATE "servers"."servers"
        SET "settings" = COALESCE("settings", '{}'::jsonb) || jsonb_build_object(${ENVIRONMENT_LABEL_KEY}::text, ${label}::text),
            "updated_at" = now()
        WHERE "id" = ${id}::uuid`;
    } else {
      await ctx.prisma.$executeRaw`UPDATE "servers"."servers"
        SET "settings" = COALESCE("settings", '{}'::jsonb) - ${ENVIRONMENT_LABEL_KEY}::text,
            "updated_at" = now()
        WHERE "id" = ${id}::uuid`;
    }

    const after = environmentLabels(servers.map((s) => (s.id === id ? { id, settings: label ? { [ENVIRONMENT_LABEL_KEY]: label } : {} } : s))).get(id) ?? null;
    await audit(ctx, request, {
      serverId: id,
      action: "SERVER_ENVIRONMENT_RENAMED",
      entity: "server",
      entityId: id,
      summary: label ? `Окружение «${before}» названо «${label}»` : `Снято название окружения «${before}» — теперь «${after}»`,
      before: { label: before },
      after: { label: after },
    });

    return { id, label: after, customLabel: label };
  });

  app.get("/api/servers/:serverId", settings, async (request) => {
    const server = await ctx.prisma.server.findUnique({ where: { id: request.serverId! } });
    if (!server) throw new NotFoundError("Сервер", request.serverId!);
    return server;
  });

  app.patch("/api/servers/:serverId", settings, async (request) => {
    const body = serverSettingsBody.parse(request.body);
    const serverId = request.serverId!;
    const before = await ctx.prisma.server.findUnique({ where: { id: serverId } });
    const updated = await ctx.prisma.server.update({ where: { id: serverId }, data: body });

    const names = body.lockedCategoryIds ? await discordNames(ctx, serverId) : null;
    const hours = (v: unknown) => (v === null || v === undefined ? "—" : `${String(v)} ч`);
    const changes = describeChanges(
      before as unknown as Record<string, unknown>,
      body as Record<string, unknown>,
      {
        defaultDeadlineHours: "срок ответа судьи",
        deadlineWarningHours: "предупреждение до срока",
        deadlineEscalationHours: "повторная эскалация",
        allowAssignOutsideStaff: "назначение вне состава",
        staleReminderHours: "напоминание о простое",
        staleRepeatHours: "повтор напоминания",
        channelMoveLock: "запрет перемещения каналов",
        lockedCategoryIds: "категории под запретом",
      },
      {
        defaultDeadlineHours: hours,
        deadlineWarningHours: hours,
        deadlineEscalationHours: hours,
        staleReminderHours: hours,
        staleRepeatHours: hours,
        lockedCategoryIds: (v) => (Array.isArray(v) && v.length ? v.map((id) => names!.channel(String(id))).join(", ") : "—"),
      },
    );
    if (changes) {
      await audit(ctx, request, {
        serverId,
        action: "SERVER_SETTINGS_UPDATED",
        entity: "settings",
        entityId: serverId,
        summary: `Настройки сервера: ${changes}`,
        before: before ? Object.fromEntries(Object.keys(body).map((key) => [key, (before as Record<string, unknown>)[key]])) : undefined,
        after: body,
      });
    }
    return updated;
  });

  app.get("/api/servers/:serverId/notification-settings", settings, async (request) => {
    const serverId = request.serverId!;
    const known = new Set<string>(NOTIFICATION_EVENT_TYPES);
    const existing = await ctx.prisma.notificationSetting.findMany({ where: { serverId }, select: { eventType: true } });
    const have = new Set(existing.map((row) => row.eventType));
    const missing = [...known].filter((eventType) => !have.has(eventType));
    if (missing.length) {
      await ctx.prisma.notificationSetting.createMany({
        data: missing.map((eventType) => ({ serverId, eventType, isEnabled: true })),
        skipDuplicates: true,
      });
    }
    const rows = await ctx.prisma.notificationSetting.findMany({ where: { serverId } });
    const order = [...known];
    return rows.filter((row) => known.has(row.eventType)).sort((a, b) => order.indexOf(a.eventType) - order.indexOf(b.eventType));
  });

  app.put("/api/servers/:serverId/notification-settings/:eventType", settings, async (request) => {
    const { eventType } = request.params as { eventType: string };
    const body = notificationSettingBody.parse(request.body);
    const serverId = request.serverId!;

    if (body.webhookUrl && !WEBHOOK_EVENTS.has(eventType)) {
      throw new AppError("Это уведомление отправляет только бот", "WEBHOOK_NOT_SUPPORTED", 400);
    }

    const before = await ctx.prisma.notificationSetting.findUnique({
      where: { serverId_eventType: { serverId, eventType } },
    });
    const fields = {
      channelId: body.channelId,
      channelKind: body.channelKind,
      isEnabled: body.isEnabled,
      mentions: body.mentions,
      ...(body.webhookUrl !== undefined ? { webhookUrl: body.webhookUrl } : {}),
      ...(body.text !== undefined ? { text: body.text || null } : {}),
    };
    const saved = await ctx.prisma.notificationSetting.upsert({
      where: { serverId_eventType: { serverId, eventType } },
      update: fields,
      create: { serverId, eventType, ...fields },
    });
    await releaseAwaitingNotifications(ctx.prisma, serverId, [eventType]);

    const names = await discordNames(ctx, serverId);
    const mention = (m: string) => {
      const [kind, id] = m.split(":");
      return kind === "role" ? names.role(id!) : `<@${id}>`;
    };
    // Ссылка вебхука — секрет: в журнале только «задан».
    const hookState = (v: string | null | undefined) => (v ? "задан" : null);
    const previous = before
      ? {
          channelId: before.channelId,
          isEnabled: before.isEnabled,
          mentions: Array.isArray(before.mentions) ? (before.mentions as string[]) : [],
          webhook: hookState(before.webhookUrl),
          text: before.text,
        }
      : { channelId: null, isEnabled: true, mentions: [] as string[], webhook: null, text: null };
    const changes = describeChanges(
      previous,
      {
        channelId: body.channelId,
        isEnabled: body.isEnabled,
        mentions: body.mentions,
        webhook: hookState(saved.webhookUrl),
        text: saved.text,
      },
      { channelId: "канал", isEnabled: "включено", mentions: "упоминания", webhook: "вебхук", text: "текст" },
      {
        channelId: (v) => (v ? names.channel(String(v)) : "—"),
        mentions: (v) => (Array.isArray(v) && v.length ? v.map((m) => mention(String(m))).join(", ") : "—"),
        webhook: (v) => (v ? "задан" : "—"),
      },
    );
    if (changes) {
      await audit(ctx, request, {
        serverId,
        action: body.channelId === null && previous.channelId ? "NOTIFICATION_CHANNEL_REMOVED" : "NOTIFICATION_SETTING_UPDATED",
        entity: "notifications",
        entityId: eventType,
        summary: `Уведомление «${EVENT_LABEL[eventType] ?? eventType}»: ${changes}`,
        before: previous,
        after: { channelId: body.channelId, channelKind: body.channelKind, isEnabled: body.isEnabled, mentions: body.mentions },
      });
    }

    return saved;
  });

  // Доступы к панели.
  app.get("/api/servers/:serverId/permissions", accessView, async (request) => {
    const rows = await ctx.prisma.permission.findMany({
      where: { serverId: request.serverId! },
      include: { user: true },
      orderBy: { grantedAt: "asc" },
    });

    const stale = rows.filter((row) => !row.user.isLocalOnly && row.user.username === row.user.discordUserId);
    await mapLimited(stale, PROFILE_CONCURRENCY, async (row) => {
      const profile = await ctx.discord.fetchUser(row.user.discordUserId).catch(() => null);
      if (!profile) return;
      row.user = await ctx.prisma.user.update({
        where: { id: row.user.id },
        data: { username: profile.username, globalName: profile.globalName, avatarUrl: profile.avatarUrl },
      });
    });

    const actor = request.accessGrant!;
    return rows.map((r) => {
      const target = { role: r.role as AccessRole, extraScopes: r.scopes };
      return {
        userId: r.userId,
        discordUserId: r.user.discordUserId,
        username: r.user.username,
        globalName: r.user.globalName,
        avatarUrl: avatarRef(r.user),
        role: r.role,
        scopes: plainExtraScopes(r.scopes),
        permissions: r.role === "DEPUTY_LEADER" ? deputyPermissionsOf(r.scopes) : [],
        manageable: r.userId !== request.currentUser!.userId && canManageAccess(actor, target),
      };
    });
  });

  const permissionList = (permissions: readonly DeputyPermission[] | undefined) =>
    permissions?.length ? permissions.map((p) => DEPUTY_PERMISSION_LABELS[p].label).join(", ") : "—";

  // Выдача доступа.
  app.put("/api/servers/:serverId/permissions", access, async (request) => {
    const body = permissionBody.parse(request.body);
    const serverId = request.serverId!;
    const actor = request.accessGrant!;

    if (body.role === "LEADER" && !canGrantRole(actor.role, "LEADER")) {
      throw new AppError(
        `Роль «${ROLE_LABELS[body.role]}» можно выдавать только с более высокой роли. ` +
          `Ваша роль — ${ROLE_LABELS[actor.role]}.`,
        "FORBIDDEN",
        403,
      );
    }

    const profile = await ctx.discord.fetchUser(body.discordUserId);
    const fromDiscord = profile ? { username: profile.username, globalName: profile.globalName, avatarUrl: profile.avatarUrl } : null;
    const user = await ctx.prisma.user.upsert({
      where: { discordUserId: body.discordUserId },
      update: fromDiscord ?? {},
      create: { discordUserId: body.discordUserId, ...(fromDiscord ?? { username: body.discordUserId }) },
    });

    const current = await ctx.prisma.permission.findUnique({
      where: { serverId_userId: { serverId, userId: user.id } },
      select: { role: true },
    });
    if (current && (current.role === "LEADER" || current.role === "DEPUTY_LEADER")) {
      throw new AppError(
        `У ${user.globalName ?? user.username} уже есть доступ «${ROLE_LABELS[current.role]}». ` +
          `Чтобы назначить его ${body.role === "LEADER" ? "лидером" : "заместителем"}, сначала заберите текущий доступ.`,
        "ALREADY_HAS_ACCESS",
        409,
      );
    }

    const { result, replaced } = await grantAccessReplacingLeader(ctx.prisma, {
      serverId,
      actor,
      actorUserId: request.currentUser!.userId,
      targetUserId: user.id,
      role: body.role,
      permissions: body.role === "DEPUTY_LEADER" ? body.permissions : undefined,
    });
    if (!result.ok) throw new AppError(result.reason, "FORBIDDEN", 403);

    if (replaced.length) {
      const names = await ctx.prisma.user.findMany({
        where: { id: { in: replaced.map((row) => row.userId) } },
        select: { id: true, username: true, globalName: true },
      });
      for (const row of replaced) {
        const who = names.find((n) => n.id === row.userId);
        await audit(ctx, request, {
          serverId,
          action: "PERMISSION_REVOKED",
          entity: "permission",
          entityId: row.userId,
          summary: `Лидер сменён: ${who?.globalName ?? who?.username ?? "прежний лидер"} больше не лидер — лидером назначен ${user.globalName ?? user.username}`,
          before: { role: "LEADER", snapshot: [{ table: "permissions", rows: row.rows }] },
        });
      }
    }

    await audit(ctx, request, {
      serverId,
      action: "PERMISSION_GRANTED",
      entity: "permission",
      entityId: user.id,
      summary:
        `Выдан доступ «${ROLE_LABELS[body.role]}» пользователю ${user.username}` +
        (result.after?.permissions ? ` — права: ${permissionList(result.after.permissions)}` : "") +
        (result.before ? ` (было «${ROLE_LABELS[result.before.role]}»)` : ""),
      before: result.before ?? undefined,
      after: result.after ?? undefined,
    });

    return ctx.prisma.permission.findUniqueOrThrow({ where: { serverId_userId: { serverId, userId: user.id } } });
  });

  // Галочки заместителя.
  app.patch("/api/servers/:serverId/permissions/:userId", access, async (request) => {
    const { userId } = z.object({ userId: z.uuid() }).parse(request.params);
    const { permissions } = deputyPermissionsBody.parse(request.body);
    const serverId = request.serverId!;

    const current = await ctx.prisma.permission.findUnique({
      where: { serverId_userId: { serverId, userId } },
      select: { role: true, user: { select: { username: true, globalName: true } } },
    });
    if (!current) throw new NotFoundError("Доступ", userId);
    if (current.role !== "DEPUTY_LEADER") {
      throw new AppError("Галочки прав есть только у заместителя лидера", "NOT_DEPUTY", 400);
    }

    const result = await grantAccess(ctx.prisma, {
      serverId,
      actor: request.accessGrant!,
      actorUserId: request.currentUser!.userId,
      targetUserId: userId,
      role: "DEPUTY_LEADER",
      permissions,
    });
    if (!result.ok) throw new AppError(result.reason, "FORBIDDEN", 403);

    if (result.changed) {
      await audit(ctx, request, {
        serverId,
        action: "PERMISSION_UPDATED",
        entity: "permission",
        entityId: userId,
        summary:
          `Изменены права заместителя ${current.user.globalName ?? current.user.username}: ` +
          `${permissionList(result.before?.permissions)} → ${permissionList(result.after?.permissions)}`,
        before: result.before ?? undefined,
        after: result.after ?? undefined,
      });
    } else {
      request.auditWritten = true;
    }
    return { ok: true, permissions: result.after?.permissions ?? [] };
  });

  // Снятие доступа.
  app.delete("/api/servers/:serverId/permissions/:userId", access, async (request) => {
    const { userId } = request.params as { userId: string };
    const serverId = request.serverId!;
    const rows = (await captureRows(ctx.prisma, "permissions", "user_id", [userId])).filter((row) => row.server_id === serverId);

    const result = await revokeAccess(ctx.prisma, {
      serverId,
      actor: request.accessGrant!,
      actorUserId: request.currentUser!.userId,
      targetUserId: userId,
    });
    if (!result.ok) {
      if (result.code === "NOT_FOUND") return { ok: true, removed: 0 };
      throw new AppError(result.reason, "FORBIDDEN", 403);
    }
    if (result.changed && result.before) {
      const target = await ctx.prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
      await audit(ctx, request, {
        serverId,
        action: "PERMISSION_REVOKED",
        entity: "permission",
        entityId: userId,
        summary: `Забран доступ «${ROLE_LABELS[result.before.role]}» у ${target?.username ?? "пользователя"}`,
        before: { ...result.before, snapshot: [{ table: "permissions", rows }] },
      });
    }
    return { ok: true, removed: result.changed ? 1 : 0 };
  });

  app.get("/api/servers/:serverId/document-types", settings, async (request) => {
    return ctx.prisma.documentType.findMany({
      where: { OR: [{ serverId: request.serverId! }, { serverId: null }] },
      orderBy: { priority: "asc" },
    });
  });
}

const ROLE_BINDING_KEYS = new Set<string>([
  ROLE_BINDING.chairman,
  ROLE_BINDING.deputyChairman,
  ROLE_BINDING.decisions,
  ROLE_BINDING.hearingGuards,
]);

// Каналы Discord.
export function registerChannelBindingRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: Guards,
): void {
  const settings = { preHandler: guards.requireServerAccess(SCOPES.settingsManage) };

  app.get("/api/servers/:serverId/channel-bindings", settings, async (request) => {
    return ctx.prisma.channelBinding.findMany({
      where: { serverId: request.serverId! },
      orderBy: { key: "asc" },
    });
  });

  app.put("/api/servers/:serverId/channel-bindings/:key", settings, async (request) => {
    const { key } = request.params as { key: string };
    const body = channelBindingBody.parse(request.body);
    const serverId = request.serverId!;
    const previous = await ctx.prisma.channelBinding.findUnique({
      where: { serverId_key: { serverId, key } },
      select: { channelId: true },
    });

    // Через вебхук: доски (вебхук правит своё сообщение), подтверждения (без кнопок) и решения.
    if (body.webhookUrl) {
      const board = key === CHANNEL_BINDING.staffBoard || key === CHANNEL_BINDING.workloadBoard;
      if (!board && key !== CHANNEL_BINDING.decisions && key !== CHANNEL_BINDING.approvals) {
        throw new AppError("Неизвестная привязка канала", "WEBHOOK_NOT_SUPPORTED", 400);
      }
      if (board) {
        await ctx.sync.bindBoardWebhook(serverId, key, body.webhookUrl);
      } else {
        await ctx.prisma.channelBinding.upsert({
          where: { serverId_key: { serverId, key } },
          update: { channelId: null, webhookUrl: body.webhookUrl, messageId: null },
          create: { serverId, key, channelId: null, webhookUrl: body.webhookUrl },
        });
      }
      await audit(ctx, request, {
        serverId,
        action: "CHANNEL_BOUND",
        entity: "channel_binding",
        entityId: key,
        summary: `«${BINDING_LABEL[key] ?? key}»: отправка через вебхук`,
        before: previous ? { channelId: previous.channelId } : undefined,
        after: { webhook: "задан" },
      });
      return { ok: true };
    }

    if (body.channelId === null) {
      const removed = await ctx.prisma.channelBinding.deleteMany({ where: { serverId, key } });
      if (removed.count) {
        await audit(ctx, request, {
          serverId,
          action: "CHANNEL_UNBOUND",
          entity: "channel_binding",
          entityId: key,
          summary: `Убран канал для «${BINDING_LABEL[key] ?? key}»${
            previous?.channelId ? `: был ${await channelTitle(ctx, serverId, previous.channelId)}` : ""
          }`,
          before: previous ? { channelId: previous.channelId } : undefined,
        });
      }
      return { ok: true, removed: true };
    }

    if (key === CHANNEL_BINDING.staffBoard || key === CHANNEL_BINDING.workloadBoard) {
      await ctx.sync.bindBoard(serverId, key, body.channelId);
    } else {
      await ctx.prisma.channelBinding.upsert({
        where: { serverId_key: { serverId, key } },
        update: { channelId: body.channelId, channelKind: body.channelKind, webhookUrl: null, messageId: null },
        create: { serverId, key, channelId: body.channelId, channelKind: body.channelKind },
      });
    }

    await audit(ctx, request, {
      serverId,
      action: "CHANNEL_BOUND",
      entity: "channel_binding",
      entityId: key,
      summary:
        previous?.channelId && previous.channelId !== body.channelId
          ? `Изменён канал для «${BINDING_LABEL[key] ?? key}»: ${await channelTitle(ctx, serverId, previous.channelId)} → ${await channelTitle(ctx, serverId, body.channelId)}`
          : `Назначен канал для «${BINDING_LABEL[key] ?? key}»: ${await channelTitle(ctx, serverId, body.channelId)}`,
      before: previous ? { channelId: previous.channelId } : undefined,
      after: { channelId: body.channelId, channelKind: body.channelKind },
    });

    return { ok: true };
  });

  // Роли ПВС и ЗПВС.
  app.get("/api/servers/:serverId/role-bindings", settings, async (request) => {
    return ctx.prisma.roleBinding.findMany({
      where: { serverId: request.serverId! },
      select: { key: true, roleIds: true },
    });
  });

  app.put("/api/servers/:serverId/role-bindings/:key", settings, async (request) => {
    const { key } = request.params as { key: string };
    const { roleIds } = roleBindingBody.parse(request.body);
    const serverId = request.serverId!;

    if (!ROLE_BINDING_KEYS.has(key)) {
      throw new AppError(`Неизвестная роль «${key}»`, "UNKNOWN_ROLE_BINDING", 400);
    }

    const before = await ctx.prisma.roleBinding.findUnique({ where: { serverId_key: { serverId, key } }, select: { roleIds: true } });
    const previous = Array.isArray(before?.roleIds) ? (before!.roleIds as string[]) : [];
    const label = ROLE_BINDING_LABEL[key] ?? key;
    const names = await discordNames(ctx, serverId);
    const list = (ids: string[]) => (ids.length ? ids.map(names.role).join(", ") : "—");

    if (roleIds.length === 0) {
      await ctx.prisma.roleBinding.deleteMany({ where: { serverId, key } });
      if (previous.length) {
        await audit(ctx, request, {
          serverId,
          action: "ROLE_BINDING_REMOVED",
          entity: "role_binding",
          entityId: key,
          summary: `Убраны роли «${label}»: ${list(previous)}`,
          before: { roleIds: previous },
        });
      }
      return { ok: true, removed: true };
    }

    await ctx.prisma.roleBinding.upsert({
      where: { serverId_key: { serverId, key } },
      update: { roleIds },
      create: { serverId, key, roleIds },
    });

    if (JSON.stringify(previous) !== JSON.stringify(roleIds)) {
      await audit(ctx, request, {
        serverId,
        action: "ROLE_BINDING_UPDATED",
        entity: "role_binding",
        entityId: key,
        summary: `Роли «${label}»: ${list(previous)} → ${list(roleIds)}`,
        before: { roleIds: previous },
        after: { roleIds },
      });
    }

    return { ok: true };
  });

  app.get("/api/servers/:serverId/discord/directory", settings, async (request) => {
    const server = await ctx.prisma.server.findUniqueOrThrow({
      where: { id: request.serverId! },
      select: { discordGuildId: true },
    });

    return ctx.discord.directory(server.discordGuildId);
  });
}
