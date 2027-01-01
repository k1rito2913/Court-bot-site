import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError, ForbiddenError, NotFoundError, ValidationError } from "@court/shared";
import { deliverFormResponse, type FormTarget } from "@court/notifications";
import { environmentLabelOf } from "@court/core";
import type { AppContext } from "../context";
import { audit, describeChanges } from "../audit";
import { avatarRef } from "../avatars";
import { FORM_LIMITS, answerText, formCopy, formFieldsSchema, readFields, sniffImage, validateAnswers, type StoredAnswer } from "../forms";
import { SCOPES, SESSION_COOKIE, type Guards } from "../middleware/rbac";
import { formBody, idParams } from "../schemas";

const FORM_LABELS: Record<string, string> = {
  title: "название",
  slug: "адрес",
  notifyChannelId: "канал",
  notifyWebhookUrl: "вебхук канала",
  notifyText: "текст сообщения",
  notifyMentions: "упоминания",
  forumChannelId: "Discord-форум",
  forumWebhookUrl: "вебхук форума",
  forumText: "текст публикации",
  forumMentions: "упоминания в форуме",
  allowAnonymous: "заполнение без авторизации",
  blockedDiscordIds: "чёрный список",
};

// Ссылка вебхука — секрет, в журнал пишем только факт.
const SECRET_FIELDS = ["notifyWebhookUrl", "forumWebhookUrl"];
const maskSecret = (value: unknown) => (value ? "задан" : "—");
const FORM_FORMAT: Record<string, (value: unknown) => string> = {
  notifyWebhookUrl: maskSecret,
  forumWebhookUrl: maskSecret,
  blockedDiscordIds: (v) => (Array.isArray(v) ? `${v.length}` : "0"),
};

function forLog(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(FORM_LABELS)) if (key in data) out[key] = SECRET_FIELDS.includes(key) ? maskSecret(data[key]) : data[key];
  return out;
}

const DELIVERY_ERRORS: Record<string, string> = {
  "discord:10003": "канал не найден",
  "discord:50001": "у бота нет доступа к каналу",
  "discord:50013": "боту не хватает прав в канале",
  "webhook:401": "вебхук недействителен",
  "webhook:404": "вебхук удалён",
  "webhook:invalid_url": "некорректная ссылка вебхука",
};

type TargetKey = "notify" | "forum";
type DeliveryState = Partial<Record<TargetKey, { ok: boolean; error: string | null; messageId: string | null; channelId: string | null; at: string }>>;

const TARGET_LABEL: Record<TargetKey, string> = { notify: "Канал", forum: "Форум" };

const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

interface FormTargets {
  notifyChannelId: string | null;
  notifyWebhookUrl: string | null;
  notifyText: string | null;
  notifyMentions: unknown;
  forumChannelId: string | null;
  forumWebhookUrl: string | null;
  forumText: string | null;
  forumMentions: unknown;
}

function targetsOf(form: FormTargets): { key: TargetKey; target: FormTarget }[] {
  const list: { key: TargetKey; target: FormTarget }[] = [];
  if (form.notifyChannelId || form.notifyWebhookUrl) {
    list.push({
      key: "notify",
      target: { kind: "TEXT", channelId: form.notifyChannelId, webhookUrl: form.notifyWebhookUrl, mentions: stringList(form.notifyMentions), text: form.notifyText },
    });
  }
  if (form.forumChannelId || form.forumWebhookUrl) {
    list.push({
      key: "forum",
      target: { kind: "FORUM", channelId: form.forumChannelId, webhookUrl: form.forumWebhookUrl, mentions: stringList(form.forumMentions), text: form.forumText },
    });
  }
  return list;
}

function deliveryError(state: unknown): string | null {
  if (!state || typeof state !== "object") return null;
  const failed = (Object.entries(state as DeliveryState) as [TargetKey, DeliveryState[TargetKey]][])
    .filter(([, result]) => result && !result.ok)
    .map(([key, result]) => `${TARGET_LABEL[key] ?? key}: ${DELIVERY_ERRORS[result!.error ?? ""] ?? result!.error ?? "ошибка"}`);
  return failed.length ? failed.join("; ") : null;
}

const AUTOSAVE_AUDIT_WINDOW_MS = 10 * 60_000;

const RESPONSE_AUTHOR = { discordUserId: true, username: true, globalName: true, avatarUrl: true, isLocalOnly: true } as const;

interface ResponseRow {
  id: string;
  createdAt: Date;
  authorDiscordId: string | null;
  authorName: string | null;
  answers: unknown;
  deliveryStatus: string;
  delivery: unknown;
  user: { discordUserId: string; username: string; globalName: string | null; avatarUrl: string | null; isLocalOnly: boolean } | null;
}

// Ответ для панели. Автор — живой профиль, а если его нет, снимок на момент отправки.
function presentResponse(row: ResponseRow) {
  return {
    id: row.id,
    createdAt: row.createdAt,
    author:
      row.user || row.authorDiscordId
        ? {
            discordUserId: row.user?.discordUserId ?? row.authorDiscordId,
            name: row.user ? (row.user.globalName ?? row.user.username) : (row.authorName ?? row.authorDiscordId),
            username: row.user?.username ?? null,
            avatarUrl: row.user ? avatarRef(row.user) : null,
          }
        : null,
    answers: Array.isArray(row.answers) ? row.answers : [],
    deliveryStatus: row.deliveryStatus,
    deliveryError: row.deliveryStatus === "FAILED" ? deliveryError(row.delivery) : null,
  };
}

const responsesQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
});

const slugParams = z.object({ slug: z.string().trim().toLowerCase().min(1).max(60) });
const responseParams = z.object({ serverId: z.uuid(), id: z.uuid(), responseId: z.uuid() });

// Формы: конструктор в панели и публичная страница заполнения.
export function registerFormRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const manage = { preHandler: guards.requireServerAccess(SCOPES.settingsManage) };
  const publicBase = ctx.env.PUBLIC_WEB_URL.replace(/\/+$/, "");

  // Автосохранение пишет часто: правки одного человека подряд — одна запись в журнале.
  const recentAutosave = (request: FastifyRequest, action: string, formId: string) =>
    ctx.prisma.auditLog.findFirst({
      where: {
        serverId: request.serverId!,
        actorId: request.currentUser!.userId,
        action,
        entity: "form",
        entityId: formId,
        createdAt: { gte: new Date(Date.now() - AUTOSAVE_AUDIT_WINDOW_MS) },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, before: true, after: true },
    });

  const rewriteAutosave = async (request: FastifyRequest, auditId: string, entry: { summary: string; before: unknown; after: unknown }): Promise<void> => {
    request.auditWritten = true;
    await ctx.prisma.auditLog.update({
      where: { id: auditId },
      data: { summary: entry.summary, before: entry.before as never, after: entry.after as never },
    });
  };

  const assertForm = async (id: string, serverId: string) => {
    const form = await ctx.prisma.form.findFirst({ where: { id, serverId } });
    if (!form) throw new NotFoundError("Форма", id);
    return form;
  };

  const assertSlugFree = async (slug: string, exceptId?: string): Promise<void> => {
    const taken = await ctx.prisma.form.findUnique({ where: { slug }, select: { id: true } });
    if (taken && taken.id !== exceptId) throw new AppError("Этот адрес уже занят другой формой", "FORM_SLUG_TAKEN", 409);
  };

  // Бот пишет только в каналы своего сервера: чужой ID в панель не подставить.
  const assertChannels = async (serverId: string, checks: { id: string | null | undefined; kind: "TEXT" | "FORUM" }[]): Promise<void> => {
    const wanted = checks.filter((check): check is { id: string; kind: "TEXT" | "FORUM" } => Boolean(check.id));
    if (wanted.length === 0) return;
    const server = await ctx.prisma.server.findUniqueOrThrow({ where: { id: serverId }, select: { discordGuildId: true } });
    const directory = await ctx.discord.directory(server.discordGuildId);

    for (const { id, kind } of wanted) {
      const channel = directory.channels.find((c) => c.id === id);
      if (channel) {
        if (channel.isForum !== (kind === "FORUM")) {
          throw new ValidationError(kind === "FORUM" ? "Для публикаций выберите канал-форум" : "Для сообщений выберите обычный канал, а не форум");
        }
        continue;
      }
      if ((await ctx.discord.channelGuildId(id)) !== server.discordGuildId) {
        throw new ValidationError("Бот не видит этот канал на сервере. Выберите канал из списка или отправляйте через вебхук");
      }
    }
  };

  const blockedUsers = async (ids: string[]) => {
    if (ids.length === 0) return [];
    const known = await ctx.prisma.user.findMany({
      where: { discordUserId: { in: ids } },
      select: { discordUserId: true, username: true, globalName: true, avatarUrl: true, isLocalOnly: true },
    });
    const byId = new Map(known.map((user) => [user.discordUserId, user]));
    return ids.map((id) => {
      const user = byId.get(id);
      return user
        ? { discordUserId: id, username: user.username, globalName: user.globalName, avatarUrl: avatarRef(user) }
        : { discordUserId: id, username: id, globalName: null, avatarUrl: null };
    });
  };

  const present = async (form: Awaited<ReturnType<typeof assertForm>>) => {
    const responseCount = await ctx.prisma.formResponse.count({ where: { formId: form.id } });
    return {
      id: form.id,
      title: form.title,
      slug: form.slug,
      fields: readFields(form.fields),
      notifyChannelId: form.notifyChannelId,
      notifyWebhookUrl: form.notifyWebhookUrl,
      notifyText: form.notifyText,
      notifyMentions: stringList(form.notifyMentions),
      forumChannelId: form.forumChannelId,
      forumWebhookUrl: form.forumWebhookUrl,
      forumText: form.forumText,
      forumMentions: stringList(form.forumMentions),
      allowAnonymous: form.allowAnonymous,
      blockedUsers: await blockedUsers(form.blockedDiscordIds),
      responseCount,
      createdAt: form.createdAt,
      updatedAt: form.updatedAt,
    };
  };

  // Вебхук заменяет канал бота, без текста и упоминаний поля пустые.
  const normalize = <T extends Partial<z.infer<typeof formBody>>>(body: T): T => {
    const out = { ...body };
    if (out.notifyWebhookUrl) Object.assign(out, { notifyChannelId: null, notifyMentions: [] });
    if (out.forumWebhookUrl) Object.assign(out, { forumChannelId: null, forumMentions: [] });
    if ("notifyText" in out) out.notifyText = out.notifyText || null;
    if ("forumText" in out) out.forumText = out.forumText || null;
    return out;
  };

  // Отправка ответа в Discord. Уже доставленные цели повторно не трогаем.
  const deliver = async (responseId: string): Promise<void> => {
    const response = await ctx.prisma.formResponse.findUnique({
      where: { id: responseId },
      include: { form: true, user: { select: { username: true, globalName: true, avatarUrl: true } } },
    });
    if (!response) return;

    const targets = targetsOf(response.form);
    if (targets.length === 0) {
      await ctx.prisma.formResponse.update({ where: { id: responseId }, data: { deliveryStatus: "NONE" } });
      return;
    }

    const answers = (Array.isArray(response.answers) ? response.answers : []) as unknown as StoredAnswer[];
    const view = {
      formTitle: response.form.title,
      authorName: response.user ? (response.user.globalName ?? response.user.username) : response.authorName,
      authorUserName: response.user ? ( response.user.username) : response.authorName,
      authorDiscordId: response.authorDiscordId,
      authorAvatarUrl: response.user?.avatarUrl ?? null,
      createdAt: response.createdAt,
      url: `${publicBase}/${response.form.slug}`,
      answers: answers.map((answer) => ({
        label: answer.label,
        text: answerText(answer),
        imageUrl: answer.type === "image" && typeof answer.value === "string" ? `${publicBase}/api/public/form-uploads/${answer.value}` : null,
      })),
    };

    const state: DeliveryState = response.delivery && typeof response.delivery === "object" ? { ...(response.delivery as DeliveryState) } : {};
    for (const key of Object.keys(state) as TargetKey[]) if (!targets.some((t) => t.key === key) && !state[key]?.ok) delete state[key];

    await Promise.all(
      targets
        .filter(({ key }) => !state[key]?.ok)
        .map(async ({ key, target }) => {
          const result = await deliverFormResponse(ctx.delivery, target, view).catch((err: unknown) => ({
            ok: false,
            messageId: null,
            threadId: null,
            retryable: true,
            error: err instanceof Error ? err.message : String(err),
          }));
          state[key] = {
            ok: result.ok,
            error: result.ok ? null : (result.error ?? "ошибка").slice(0, 300),
            messageId: result.messageId,
            channelId: result.threadId ?? target.channelId,
            at: new Date().toISOString(),
          };
          if (!result.ok) ctx.logger.warn({ responseId, target: key, error: result.error }, "Ответ на форму не доставлен в Discord");
        }),
    );

    const allSent = targets.every(({ key }) => state[key]?.ok);
    await ctx.prisma.formResponse.update({
      where: { id: responseId },
      data: { delivery: state as never, deliveryStatus: allSent ? "SENT" : "FAILED" },
    });
  };

  const deliverInBackground = (responseId: string): void => {
    void deliver(responseId).catch((err: unknown) => {
      ctx.logger.error({ responseId, err: err instanceof Error ? err.message : String(err) }, "Не удалось отправить ответ на форму в Discord");
    });
  };

  app.get("/api/servers/:serverId/forms", manage, async (request) => {
    const forms = await ctx.prisma.form.findMany({
      where: { serverId: request.serverId! },
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { responses: true } } },
    });
    const latest = forms.length
      ? await ctx.prisma.formResponse.groupBy({ by: ["formId"], where: { formId: { in: forms.map((f) => f.id) } }, _max: { createdAt: true } })
      : [];
    const lastAt = new Map(latest.map((row) => [row.formId, row._max.createdAt]));

    return forms.map((form) => ({
      id: form.id,
      title: form.title,
      slug: form.slug,
      questionCount: readFields(form.fields).filter((field) => field.type !== "info").length,
      responseCount: form._count.responses,
      lastResponseAt: lastAt.get(form.id) ?? null,
      notify: form.notifyWebhookUrl ? "webhook" : form.notifyChannelId ? "bot" : null,
      notifyChannelId: form.notifyChannelId,
      forum: form.forumWebhookUrl ? "webhook" : form.forumChannelId ? "bot" : null,
      forumChannelId: form.forumChannelId,
      allowAnonymous: form.allowAnonymous,
      createdAt: form.createdAt,
    }));
  });

  app.post("/api/servers/:serverId/forms", manage, async (request, reply) => {
    const body = normalize(formBody.parse(request.body));
    const serverId = request.serverId!;
    await assertSlugFree(body.slug);
    await assertChannels(serverId, [
      { id: body.notifyChannelId, kind: "TEXT" },
      { id: body.forumChannelId, kind: "FORUM" },
    ]);

    const created = await ctx.prisma.form.create({ data: { serverId, ...body, fields: [] } });
    await audit(ctx, request, {
      serverId,
      action: "FORM_CREATED",
      entity: "form",
      entityId: created.id,
      summary: `Создана форма «${created.title}»: /f/${created.slug}`,
      after: forLog(created as unknown as Record<string, unknown>),
    });

    reply.code(201);
    return present(created);
  });

  app.get("/api/servers/:serverId/forms/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    return present(await assertForm(id, request.serverId!));
  });

  app.patch("/api/servers/:serverId/forms/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const raw = (request.body ?? {}) as Record<string, unknown>;
    const parsed = formBody.partial().parse(raw);
    const body = normalize(Object.fromEntries(Object.entries(parsed).filter(([key]) => key in raw)) as typeof parsed);
    const serverId = request.serverId!;

    const before = await assertForm(id, serverId);
    if (body.slug && body.slug !== before.slug) await assertSlugFree(body.slug, id);
    await assertChannels(serverId, [
      { id: body.notifyChannelId !== before.notifyChannelId ? body.notifyChannelId : null, kind: "TEXT" },
      { id: body.forumChannelId !== before.forumChannelId ? body.forumChannelId : null, kind: "FORUM" },
    ]);

    const updated = await ctx.prisma.form.update({ where: { id }, data: body });
    const changes = describeChanges(before as unknown as Record<string, unknown>, body as Record<string, unknown>, FORM_LABELS, FORM_FORMAT);
    if (!changes) {
      request.auditWritten = true;
      return present(updated);
    }

    await audit(ctx, request, {
      serverId,
      action: "FORM_UPDATED",
      entity: "form",
      entityId: id,
      summary: `Форма «${before.title}»: ${changes}`,
      before: forLog(Object.fromEntries(Object.keys(body).map((key) => [key, (before as Record<string, unknown>)[key]]))),
      after: forLog(body as Record<string, unknown>),
    });
    return present(updated);
  });

  app.put("/api/servers/:serverId/forms/:id/fields", { ...manage, bodyLimit: 5 * 1024 * 1024 }, async (request) => {
    const { id } = idParams.parse(request.params);
    const { fields } = z.object({ fields: formFieldsSchema }).parse(request.body);
    const before = await assertForm(id, request.serverId!);

    const updated = await ctx.prisma.form.update({ where: { id }, data: { fields } });
    const questions = fields.filter((field) => field.type !== "info").length;
    const summary = `Форма «${before.title}»: изменены вопросы — теперь вопросов ${questions}, информационных блоков ${fields.length - questions}`;
    const after = { fields: fields.map((field) => ({ type: field.type, label: field.label })) };

    const recent = await recentAutosave(request, "FORM_FIELDS_UPDATED", id);
    if (recent) {
      await rewriteAutosave(request, recent.id, { summary, before: recent.before, after });
    } else {
      await audit(ctx, request, {
        serverId: request.serverId!,
        action: "FORM_FIELDS_UPDATED",
        entity: "form",
        entityId: id,
        summary,
        before: { fields: readFields(before.fields).map((field) => ({ type: field.type, label: field.label })) },
        after,
      });
    }
    return present(updated);
  });

  app.delete("/api/servers/:serverId/forms/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const form = await assertForm(id, request.serverId!);
    const responses = await ctx.prisma.formResponse.count({ where: { formId: id } });
    await ctx.prisma.form.delete({ where: { id } });
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "FORM_DELETED",
      entity: "form",
      entityId: id,
      summary: `Удалена форма «${form.title}» (/f/${form.slug})${responses ? ` вместе с ответами: ${responses}` : ""}`,
      // Копия для восстановления из журнала; ответы в неё не входят, вебхуки зашифрованы.
      before: { ...forLog(form as unknown as Record<string, unknown>), snapshot: formCopy(form, ctx.env.SESSION_SECRET!) },
    });
    return { ok: true };
  });

  app.get("/api/servers/:serverId/forms/:id/responses", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const { page, perPage } = responsesQuery.parse(request.query);
    await assertForm(id, request.serverId!);

    const [total, rows] = await Promise.all([
      ctx.prisma.formResponse.count({ where: { formId: id } }),
      ctx.prisma.formResponse.findMany({
        where: { formId: id },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * perPage,
        take: perPage,
        include: { user: { select: RESPONSE_AUTHOR } },
      }),
    ]);

    return { total, page, perPage, items: rows.map(presentResponse) };
  });

  // Один ответ: по ссылке из Discord он может быть не на первой странице списка.
  app.get("/api/servers/:serverId/forms/:id/responses/:responseId", manage, async (request) => {
    const { id, responseId } = responseParams.parse(request.params);
    await assertForm(id, request.serverId!);
    const row = await ctx.prisma.formResponse.findFirst({ where: { id: responseId, formId: id }, include: { user: { select: RESPONSE_AUTHOR } } });
    if (!row) throw new NotFoundError("Ответ", responseId);
    return presentResponse(row);
  });

  app.delete("/api/servers/:serverId/forms/:id/responses/:responseId", manage, async (request) => {
    const { id, responseId } = responseParams.parse(request.params);
    const form = await assertForm(id, request.serverId!);
    const removed = await ctx.prisma.formResponse.deleteMany({ where: { id: responseId, formId: id } });
    if (removed.count === 0) throw new NotFoundError("Ответ", responseId);
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "FORM_RESPONSE_DELETED",
      entity: "form",
      entityId: id,
      summary: `Форма «${form.title}»: удалён ответ`,
      before: { responseId },
    });
    return { ok: true };
  });

  // Повторная отправка ответа, который не дошёл до Discord.
  app.post("/api/servers/:serverId/forms/:id/responses/:responseId/resend", manage, async (request) => {
    const { id, responseId } = responseParams.parse(request.params);
    const form = await assertForm(id, request.serverId!);
    const response = await ctx.prisma.formResponse.findFirst({ where: { id: responseId, formId: id }, select: { id: true } });
    if (!response) throw new NotFoundError("Ответ", responseId);
    if (targetsOf(form).length === 0) throw new ValidationError("У формы не настроена отправка в Discord");

    await deliver(responseId);
    const after = await ctx.prisma.formResponse.findUniqueOrThrow({ where: { id: responseId }, select: { deliveryStatus: true, delivery: true } });
    const error = after.deliveryStatus === "FAILED" ? deliveryError(after.delivery) : null;
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "FORM_RESPONSE_RESENT",
      entity: "form",
      entityId: id,
      summary: `Форма «${form.title}»: ответ отправлен в Discord повторно${error ? ` — не доставлен (${error})` : ""}`,
      after: { responseId, deliveryStatus: after.deliveryStatus },
    });
    return { ok: after.deliveryStatus === "SENT", deliveryStatus: after.deliveryStatus, deliveryError: error };
  });

  // Публичная часть: страница заполнения.

  // Кто заполняет. Сессия необязательна, поэтому в журнал панели запрос не попадает.
  const viewerOf = async (request: FastifyRequest) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return null;
    const resolved = await ctx.sessions.resolve(token).catch(() => null);
    if (!resolved) return null;
    return ctx.prisma.user.findUnique({
      where: { id: resolved.user.userId },
      select: { id: true, discordUserId: true, username: true, globalName: true, avatarUrl: true, isLocalOnly: true },
    });
  };

  const publicForm = async (rawParams: unknown) => {
    const { slug } = slugParams.parse(rawParams);
    const form = await ctx.prisma.form.findFirst({
      where: { slug, server: { deletedAt: null, isActive: true } },
      include: { server: { select: { name: true, iconUrl: true, settings: true } } },
    });
    if (!form) throw new AppError("Форма не найдена или больше не принимает ответы", "NOT_FOUND", 404);
    return form;
  };

  type Viewer = NonNullable<Awaited<ReturnType<typeof viewerOf>>>;
  const stateFor = (form: { allowAnonymous: boolean; blockedDiscordIds: string[] }, viewer: Viewer | null): "open" | "auth_required" | "blocked" =>
    viewer && form.blockedDiscordIds.includes(viewer.discordUserId) ? "blocked" : !viewer && !form.allowAnonymous ? "auth_required" : "open";

  const assertCanFill = (form: { allowAnonymous: boolean; blockedDiscordIds: string[] }, viewer: Viewer | null): void => {
    const state = stateFor(form, viewer);
    if (state === "auth_required") throw new AppError("Чтобы заполнить форму, войдите через Discord", "UNAUTHORIZED", 401);
    if (state === "blocked") throw new ForbiddenError("Вам закрыт доступ к этой форме");
  };

  app.get("/api/public/forms/:slug", async (request) => {
    const form = await publicForm(request.params);
    const viewer = await viewerOf(request);
    const state = stateFor(form, viewer);
    return {
      title: form.title,
      slug: form.slug,
      state,
      requiresAuth: !form.allowAnonymous,
      // Ведомство, которое собирает ответы: подпись окружения или название сервера Discord.
      owner: {
        name: environmentLabelOf(form.server.settings) ?? form.server.name,
        iconUrl: form.server.iconUrl?.startsWith("https://cdn.discordapp.com/") ? form.server.iconUrl : null,
      },
      fields: state === "open" ? readFields(form.fields) : [],
      viewer: viewer
        ? { discordUserId: viewer.discordUserId, username: viewer.username, name: viewer.globalName ?? viewer.username, avatarUrl: avatarRef(viewer) }
        : null,
    };
  });

  app.post("/api/public/forms/:slug/uploads", { bodyLimit: 8 * 1024 * 1024 }, async (request, reply) => {
    const form = await publicForm(request.params);
    assertCanFill(form, await viewerOf(request));
    if (!readFields(form.fields).some((field) => field.type === "image")) throw new ValidationError("В этой форме нет вопросов с изображением");

    const { data } = z.object({ data: z.string().min(1) }).parse(request.body);
    const bytes = Buffer.from(data.replace(/^data:[^,]*,/, ""), "base64");
    if (bytes.length === 0) throw new ValidationError("Выберите файл");
    if (bytes.length > FORM_LIMITS.imageBytes) throw new ValidationError("Размер изображения не должен превышать 5 МБ");
    const mimeType = sniffImage(bytes);
    if (!mimeType) throw new ValidationError("Неподдерживаемый формат: загрузите PNG, JPEG, WebP или GIF");

    // Загруженное, но так и не отправленное, через сутки убираем.
    await ctx.prisma.formUpload.deleteMany({ where: { responseId: null, createdAt: { lt: new Date(Date.now() - 86_400_000) } } });
    const upload = await ctx.prisma.formUpload.create({ data: { formId: form.id, mimeType, size: bytes.length, bytes }, select: { id: true } });

    reply.code(201);
    return { id: upload.id, url: `/api/public/form-uploads/${upload.id}` };
  });

  app.post("/api/public/forms/:slug/responses", async (request, reply) => {
    const form = await publicForm(request.params);
    const viewer = await viewerOf(request);
    assertCanFill(form, viewer);

    const fields = readFields(form.fields);
    if (!fields.some((field) => field.type !== "info")) throw new ValidationError("В форме пока нет вопросов");

    const body = z.object({ answers: z.record(z.string(), z.unknown()) }).parse(request.body);
    const checked = validateAnswers(fields, body.answers);
    if (!checked.ok) throw new ValidationError("Проверьте ответы: не все вопросы заполнены верно", checked.errors);

    const targets = targetsOf(form);
    const responseId = await ctx.prisma.$transaction(async (tx) => {
      const created = await tx.formResponse.create({
        data: {
          formId: form.id,
          userId: viewer?.id ?? null,
          authorDiscordId: viewer?.discordUserId ?? null,
          authorName: viewer ? (viewer.globalName ?? viewer.username) : null,
          answers: checked.answers as never,
          deliveryStatus: targets.length ? "PENDING" : "NONE",
          ipAddress: request.ip?.slice(0, 64) ?? null,
        },
        select: { id: true },
      });
      if (checked.uploadIds.length) {
        const attached = await tx.formUpload.updateMany({
          where: { id: { in: checked.uploadIds }, formId: form.id, responseId: null },
          data: { responseId: created.id },
        });
        if (attached.count !== checked.uploadIds.length) throw new ValidationError("Изображение не найдено, прикрепите его ещё раз");
      }
      return created.id;
    });

    if (targets.length) deliverInBackground(responseId);

    reply.code(201);
    return { ok: true };
  });

  // Изображение из ответа. Адрес не угадать, поэтому его можно показать и в Discord.
  app.get("/api/public/form-uploads/:id", async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const upload = await ctx.prisma.formUpload.findUnique({ where: { id }, select: { mimeType: true, bytes: true } });
    if (!upload) throw new AppError("Изображение не найдено", "NOT_FOUND", 404);
    return reply
      .header("Content-Type", upload.mimeType)
      .header("Content-Disposition", "inline")
      .header("Cache-Control", "public, max-age=31536000, immutable")
      .send(Buffer.from(upload.bytes));
  });
}
