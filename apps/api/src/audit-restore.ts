import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "@court/shared";
import { canManageAccess, docflowNodeCaption, type AccessRole } from "@court/core";
import { edgeRestorable, isDocflowError, nodeRestorable, restoreEdge, restoreNode } from "@court/db";
import type { AppContext } from "./context";
import { audit } from "./audit";
import { SCOPES, type Guards } from "./middleware/rbac";
import { MEMBER_STATUS_LABELS, changeMemberStatus, memberStatus, undeleteMember, type MemberStatusValue } from "./routes/staff.routes";
import { planSnapshotRestore, readSnapshot, restoreSnapshot, snapshotPresent } from "./snapshots";
import { openSecret, readFormCopy } from "./forms";

// Восстановление из журнала.
const DEVELOPER_ONLY = "developer";

export const RESTORABLE_ACTIONS: Record<string, string> = {
  DOCFLOW_NODE_DELETED: SCOPES.docflowManage,
  DOCFLOW_EDGE_DELETED: SCOPES.docflowManage,
  BOT_MESSAGE_DELETED: SCOPES.auditRestore,
  MEMBER_STATUS_CHANGED: SCOPES.staffManage,
  MEMBER_DELETED: SCOPES.staffManage,
  TEMPLATE_UPDATED: SCOPES.docflowManage,
  TEMPLATE_DELETED: SCOPES.docflowManage,
  BONUS_PAYOUT_DELETED: SCOPES.economyIssue,
  REPORT_DELETED: SCOPES.reportsPublish,
  PERMISSION_REVOKED: SCOPES.accessManage,
  SITE_PERSON_DELETED: SCOPES.settingsManage,
  SITE_TEMPLATE_DELETED: SCOPES.docflowManage,
  SITE_EVIDENCE_REMOVED: SCOPES.settingsManage,
  SITE_CASE_PARTY_REMOVED: SCOPES.settingsManage,
  SITE_DOCUMENT_DELETED: DEVELOPER_ONLY,
  SITE_WARRANT_DELETED: DEVELOPER_ONLY,
  ECONOMY_PRICE_CLOSED: SCOPES.economyManage,
  CASE_UNASSIGNED: SCOPES.casesManage,
  CASE_DELETED: SCOPES.casesManage,
  FORM_DELETED: SCOPES.settingsManage,
};

const SNAPSHOT_ACTIONS = new Set([
  "CASE_DELETED",
  "BONUS_PAYOUT_DELETED",
  "REPORT_DELETED",
  "PERMISSION_REVOKED",
  "SITE_PERSON_DELETED",
  "SITE_TEMPLATE_DELETED",
  "SITE_WARRANT_DELETED",
  "SITE_EVIDENCE_REMOVED",
  "SITE_CASE_PARTY_REMOVED",
]);

const RESTORED_LABEL: Record<string, string> = {
  CASE_DELETED: "Восстановлено обращение",
  BONUS_PAYOUT_DELETED: "Восстановлен список на премии",
  REPORT_DELETED: "Восстановлен отчёт статистики",
  PERMISSION_REVOKED: "Возвращён доступ к панели",
  SITE_PERSON_DELETED: "Восстановлен человек в реестре сайта",
  SITE_TEMPLATE_DELETED: "Восстановлен шаблон сайта",
  SITE_EVIDENCE_REMOVED: "Восстановлено доказательство",
  SITE_CASE_PARTY_REMOVED: "Восстановлен участник дела",
  SITE_DOCUMENT_DELETED: "Восстановлен акт на сайте",
  SITE_WARRANT_DELETED: "Восстановлен ордер на сайте",
  ECONOMY_PRICE_CLOSED: "Цена услуги снова действует",
  CASE_UNASSIGNED: "Сотрудник возвращён в обращение",
};

type UnassignCopy = { id: string; role: string; isPresiding: boolean }[];

const TEMPLATE_FIELDS = ["name", "description", "documentType", "style", "content"] as const;
type TemplateFields = Partial<Record<(typeof TEMPLATE_FIELDS)[number], string>>;

function templateBefore(value: unknown): TemplateFields | null {
  const obj = asObject(value);
  if (!obj) return null;
  const fields = Object.fromEntries(TEMPLATE_FIELDS.filter((f) => typeof obj[f] === "string").map((f) => [f, obj[f] as string]));
  return Object.keys(fields).some((f) => f !== "name") ? fields : null;
}

type TemplateCopy = { template: { id: string; name: string; description: string; documentType: string; style: string; content: string; posX: number | null; posY: number | null }; nodeIds: string[] };
const templateCopy = (value: unknown): TemplateCopy | null => {
  const obj = asObject(value) as TemplateCopy | null;
  return obj && obj.template && typeof obj.template.id === "string" && typeof obj.template.content === "string" ? obj : null;
};

type Json = Record<string, unknown> | null;
export type AuditEntryForRestore = { id: string; action: string; entityId: string | null; before: unknown; after: unknown };

export type RestoreInfo = {
  available: boolean;
  reason: string | null;
  scope: string | null;
  restored: { auditId: string | null; at: string | null; actor: { username: string; globalName: string | null; discordUserId: string; avatarUrl: string | null } | null } | null;
  revertOf: string | null;
};

const asObject = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const revertOfOf = (entry: { after: unknown }) => {
  const value = asObject(entry.after)?.revertOf;
  return typeof value === "string" ? value : null;
};
const isStatus = (value: unknown): value is MemberStatusValue => value === "ACTIVE" || value === "SUSPENDED" || value === "DISMISSED";

async function revertsFor(ctx: AppContext, serverId: string, ids: string[]) {
  const map = new Map<string, NonNullable<RestoreInfo["restored"]>>();
  if (!ids.length) return map;
  const rows = await ctx.prisma.auditLog.findMany({
    where: { serverId, OR: ids.map((id) => ({ after: { path: ["revertOf"], equals: id } })) },
    orderBy: { createdAt: "asc" },
    select: { id: true, createdAt: true, after: true, actor: { select: { username: true, globalName: true, discordUserId: true, avatarUrl: true } } },
  });
  for (const row of rows) {
    const of = revertOfOf(row);
    if (of && !map.has(of)) map.set(of, { auditId: row.id, at: row.createdAt.toISOString(), actor: row.actor });
  }
  return map;
}

export async function describeRestore(ctx: AppContext, serverId: string, entries: AuditEntryForRestore[]): Promise<Map<string, RestoreInfo>> {
  const result = new Map<string, RestoreInfo>();
  const candidates = entries.filter((e) => RESTORABLE_ACTIONS[e.action] && !revertOfOf(e));
  const reverted = await revertsFor(ctx, serverId, candidates.map((e) => e.id));

  const messageIds = candidates
    .filter((e) => e.action === "BOT_MESSAGE_DELETED")
    .map((e) => asObject(e.after)?.messageId)
    .filter((id): id is string => typeof id === "string");
  let artifacts = new Map<string, { id: string; label: string; kind: string; restored: boolean; superseded: boolean }>();
  if (messageIds.length) {
    try {
      artifacts = await ctx.recovery.artifactsForMessages(serverId, messageIds);
    } catch {
      artifacts = new Map();
    }
  }

  const members = new Map<string, Awaited<ReturnType<typeof memberStatus>>>();
  const member = async (id: string) => {
    if (!members.has(id)) members.set(id, await memberStatus(ctx, serverId, id));
    return members.get(id) ?? null;
  };

  for (const entry of entries) {
    const revertOf = revertOfOf(entry);
    const scope = RESTORABLE_ACTIONS[entry.action] ?? null;
    const info: RestoreInfo = { available: false, reason: null, scope: revertOf ? null : scope, restored: null, revertOf };
    result.set(entry.id, info);
    if (!scope || revertOf) continue;

    const done = reverted.get(entry.id);
    if (done) {
      info.restored = done;
      continue;
    }

    try {
      switch (entry.action) {
        case "DOCFLOW_NODE_DELETED": {
          const check = await nodeRestorable(ctx.prisma, entry.before);
          if (check.ok) info.available = true;
          else info.reason = check.reason;
          break;
        }
        case "DOCFLOW_EDGE_DELETED": {
          const check = await edgeRestorable(ctx.prisma, entry.before);
          if (check.ok) info.available = true;
          else info.reason = check.reason;
          break;
        }
        case "BOT_MESSAGE_DELETED": {
          const messageId = asObject(entry.after)?.messageId;
          const artifact = typeof messageId === "string" ? artifacts.get(messageId) : undefined;
          if (!artifact) info.reason = "Сообщения нет в реестре бота — его можно вернуть из «Объектов Discord»";
          else if (artifact.restored) info.restored = { auditId: null, at: null, actor: null };
          else if (artifact.superseded) info.reason = "На его месте уже опубликовано новое сообщение";
          else info.available = true;
          break;
        }
        case "MEMBER_STATUS_CHANGED": {
          const before = asObject(entry.before)?.status;
          const after = asObject(entry.after)?.status;
          const current = entry.entityId ? await member(entry.entityId) : null;
          if (!isStatus(before) || !isStatus(after)) info.reason = "В записи нет прежнего статуса";
          else if (!current) info.reason = "Сотрудника больше нет в составе";
          else if (current.deleted) info.reason = "Сотрудник удалён из состава";
          else if (current.status !== after) info.reason = "Статус с тех пор уже менялся";
          else info.available = true;
          break;
        }
        case "MEMBER_DELETED": {
          const current = entry.entityId ? await member(entry.entityId) : null;
          if (!current) info.reason = "Сотрудника больше нет в базе";
          else if (!current.deleted) info.reason = "Сотрудник уже возвращён";
          else info.available = true;
          break;
        }
        case "TEMPLATE_UPDATED": {
          const before = templateBefore(entry.before);
          const template = entry.entityId
            ? await ctx.prisma.template.findUnique({ where: { id: entry.entityId }, select: { name: true, description: true, documentType: true, style: true, content: true } })
            : null;
          if (!before) info.reason = "Правка записана до того, как журнал начал хранить прежний вид шаблона";
          else if (!template) info.reason = "Шаблона больше нет";
          else if (Object.entries(before).every(([field, value]) => template[field as keyof typeof template] === value)) info.reason = "Шаблон уже в этом виде";
          else info.available = true;
          break;
        }
        case "TEMPLATE_DELETED": {
          const copy = templateCopy(entry.before);
          if (!copy) info.reason = "Удалено до того, как журнал начал сохранять копии";
          else if (await ctx.prisma.template.findUnique({ where: { id: copy.template.id }, select: { id: true } })) info.reason = "Шаблон уже на месте";
          else info.available = true;
          break;
        }
        case "FORM_DELETED": {
          const copy = readFormCopy(entry.before);
          if (!copy) info.reason = "Удалено до того, как журнал начал сохранять копии";
          else if (await ctx.prisma.form.findUnique({ where: { id: copy.id }, select: { id: true } })) info.reason = "Форма уже на месте";
          else if (await ctx.prisma.form.findUnique({ where: { slug: copy.slug }, select: { id: true } })) info.reason = "Адрес формы уже занят другой формой";
          else info.available = true;
          break;
        }
        case "SITE_DOCUMENT_DELETED": {
          const rows = entry.entityId
            ? await ctx.prisma.$queryRaw<{ deleted: boolean }[]>`SELECT ("deletedAt" IS NOT NULL) AS deleted FROM "site"."Document" WHERE "id" = ${entry.entityId}`
            : [];
          if (!rows[0]) info.reason = "Акта больше нет в базе";
          else if (!rows[0].deleted) info.reason = "Акт уже на месте";
          else info.available = true;
          break;
        }
        case "ECONOMY_PRICE_CLOSED": {
          const priceId = asObject(entry.before)?.priceId;
          if (typeof priceId !== "string") {
            info.reason = "Закрыто до того, как журнал начал запоминать цену";
            break;
          }
          const active = await ctx.prisma.$queryRaw<{ n: bigint }[]>`
            SELECT COUNT(*) AS n FROM "payments"."service_prices"
             WHERE "server_id" = ${serverId}::uuid AND "key" = ${entry.entityId ?? ""} AND "effective_to" IS NULL`;
          if (Number(active[0]?.n ?? 0) > 0) info.reason = "По этому типу уже действует другая цена";
          else info.available = true;
          break;
        }
        case "CASE_UNASSIGNED": {
          const copy = asObject(entry.before)?.assignments as UnassignCopy | undefined;
          const memberId = asObject(entry.after)?.memberId;
          if (!Array.isArray(copy) || !copy.length || typeof memberId !== "string") {
            info.reason = "Снято до того, как журнал начал запоминать назначение";
            break;
          }
          const again = await ctx.prisma.caseAssignment.count({ where: { caseId: entry.entityId!, memberId, activeFlag: true } });
          const presidingTaken =
            copy.some((a) => a.isPresiding) &&
            (await ctx.prisma.caseAssignment.count({ where: { caseId: entry.entityId!, activeFlag: true, isPresiding: true } })) > 0;
          if (again > 0) info.reason = "Сотрудник уже снова в обращении";
          else if (presidingTaken) info.reason = "Председательствующий в обращении уже другой";
          else info.available = true;
          break;
        }
        default: {
          if (!SNAPSHOT_ACTIONS.has(entry.action)) break;
          const snapshot = readSnapshot(entry.before);
          if (!snapshot || !snapshot[0]?.rows.length) info.reason = "Удалено до того, как журнал начал сохранять копии";
          else if (await snapshotPresent(ctx.prisma, snapshot)) info.reason = "Уже на месте";
          else if (entry.action === "PERMISSION_REVOKED") {
            const row = snapshot[0].rows[0] as { user_id?: string; role?: string };
            const current = await ctx.prisma.permission.findFirst({ where: { serverId, userId: row.user_id ?? "" }, select: { role: true } });
            const leaderTaken =
              row.role === "LEADER" && (await ctx.prisma.permission.count({ where: { serverId, role: "LEADER" } })) > 0;
            if (current) info.reason = "У пользователя сейчас другой доступ";
            else if (leaderTaken) info.reason = "Лидер уже назначен — лидер у сервера один";
            else info.available = true;
          } else if (entry.action === "CASE_DELETED") {
            const row = snapshot[0].rows[0] as { url?: string; external_id?: string };
            const again = await ctx.prisma.case.findFirst({
              where: { serverId, OR: [{ url: row.url ?? "" }, { externalId: row.external_id ?? "" }] },
              select: { id: true },
            });
            if (again) info.reason = "По этой теме уже заведено новое обращение";
            else {
              const plan = await planSnapshotRestore(ctx.prisma as never, snapshot);
              if (plan.blocked) info.reason = plan.blocked;
              else info.available = true;
            }
          } else if (entry.action === "SITE_WARRANT_DELETED") {
            const number = (snapshot[0].rows[0] as { number?: string }).number ?? "";
            const taken = await ctx.prisma.$queryRaw<{ id: string }[]>`SELECT "id" FROM "site"."Warrant" WHERE "number" = ${number} LIMIT 1`;
            if (taken.length) info.reason = "Номер ордера уже занят другим ордером";
            else info.available = true;
          } else info.available = true;
        }
      }
    } catch {
      info.reason = "Не удалось проверить, можно ли вернуть";
    }
  }
  return result;
}

export async function restoreFromAudit(
  ctx: AppContext,
  guards: Guards,
  request: FastifyRequest,
  reply: FastifyReply,
  auditId: string,
): Promise<{ message: string; warning?: string }> {
  const serverId = request.serverId!;
  const entry = await ctx.prisma.auditLog.findFirst({
    where: { id: auditId, serverId },
    select: { id: true, action: true, entity: true, entityId: true, summary: true, before: true, after: true },
  });
  if (!entry) throw new AppError("Событие не найдено", "NOT_FOUND", 404);

  const scope = RESTORABLE_ACTIONS[entry.action];
  if (!scope || revertOfOf(entry)) throw new AppError("Это действие нельзя отменить из журнала", "NOT_RESTORABLE", 400);

  if (scope === DEVELOPER_ONLY) await guards.requireDeveloper(request, reply);
  else await guards.requireServerAccess(scope as Parameters<Guards["requireServerAccess"]>[0])(request, reply);

  if (entry.action === "PERMISSION_REVOKED") {
    const row = readSnapshot(entry.before)?.[0]?.rows[0] as { role?: string; scopes?: unknown; user_id?: string } | undefined;
    const grant = request.accessGrant;
    const target = { role: (row?.role ?? "LEADER") as AccessRole, extraScopes: row?.scopes ?? [] };
    if (!grant || (grant.role !== "DEVELOPER" && (!canManageAccess(grant, target) || row?.user_id === request.currentUser?.userId))) {
      throw new AppError("Вернуть этот доступ вы не можете: он не ниже вашего", "FORBIDDEN", 403);
    }
  }

  const info = (await describeRestore(ctx, serverId, [entry])).get(entry.id)!;
  if (info.restored) throw new AppError("Событие уже восстановлено", "ALREADY_RESTORED", 409);
  if (!info.available) throw new AppError(info.reason ?? "Вернуть нельзя", "NOT_RESTORABLE", 409);

  const unwrap = <T>(value: T | { error: string; status: number }): T => {
    if (isDocflowError(value)) throw new AppError(value.error, "DOCFLOW", value.status);
    return value as T;
  };

  switch (entry.action) {
    case "DOCFLOW_NODE_DELETED": {
      const restored = unwrap(await restoreNode(ctx.prisma, entry.before));
      const caption = docflowNodeCaption(restored.title);
      const edges = restored.restoredEdges ? `, связей: ${restored.restoredEdges}` : "";
      await audit(ctx, request, {
        serverId,
        action: "DOCFLOW_NODE_RESTORED",
        entity: "docflow",
        entityId: restored.id,
        summary: `Восстановлен узел документооборота «${caption}»${edges}`,
        after: { revertOf: entry.id, restoredEdges: restored.restoredEdges, skippedEdges: restored.skippedEdges, templateLost: restored.templateLost },
      });
      const warnings = [
        restored.skippedEdges ? `не вернулись связи с удалёнными узлами: ${restored.skippedEdges}` : "",
        restored.templateLost ? "его шаблон был удалён — документ вернулся без шаблона" : "",
      ].filter(Boolean);
      return {
        message: `«${caption}» снова на схеме`,
        ...(warnings.length ? { warning: `«${caption}» восстановлен, но ${warnings.join("; ")}` } : {}),
      };
    }
    case "DOCFLOW_EDGE_DELETED": {
      const { edge, summary } = unwrap(await restoreEdge(ctx.prisma, entry.before));
      await audit(ctx, request, {
        serverId,
        action: "DOCFLOW_EDGE_RESTORED",
        entity: "docflow",
        entityId: edge.id,
        summary: `Восстановлена ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`,
        after: { revertOf: entry.id },
      });
      return { message: "Связь снова на схеме" };
    }
    case "BOT_MESSAGE_DELETED": {
      const messageId = String(asObject(entry.after)?.messageId ?? "");
      const artifact = (await ctx.recovery.artifactsForMessages(serverId, [messageId])).get(messageId);
      if (!artifact) throw new AppError("Сообщения нет в реестре бота", "NOT_RESTORABLE", 409);
      const target = `artifact:${artifact.id}`;
      const message = await ctx.recovery.restore(serverId, target);
      await audit(ctx, request, {
        serverId,
        action: "DISCORD_OBJECT_RESTORED",
        entity: "discord",
        entityId: target,
        summary: `Восстановление в Discord (${target}): ${message}`,
        after: { target, revertOf: entry.id },
      });
      return { message };
    }
    case "MEMBER_STATUS_CHANGED": {
      const back = asObject(entry.before)?.status as MemberStatusValue;
      const { current, name } = await changeMemberStatus(ctx, serverId, entry.entityId!, back);
      await audit(ctx, request, {
        serverId,
        action: "MEMBER_STATUS_RESTORED",
        entity: "member",
        entityId: entry.entityId,
        summary: `Отменена смена статуса: сотрудник ${name} снова «${MEMBER_STATUS_LABELS[back]}»`,
        before: { status: current },
        after: { status: back, revertOf: entry.id },
      });
      return { message: `${name}: статус снова «${MEMBER_STATUS_LABELS[back]}»` };
    }
    case "MEMBER_DELETED": {
      await undeleteMember(ctx, serverId, entry.entityId!);
      const name = (await memberStatus(ctx, serverId, entry.entityId!))?.name ?? "сотрудник";
      await audit(ctx, request, {
        serverId,
        action: "MEMBER_UNDELETED",
        entity: "member",
        entityId: entry.entityId,
        summary: `Сотрудник ${name} возвращён в раздел «Уволенные»`,
        after: { revertOf: entry.id },
      });
      return { message: `${name} снова в разделе «Уволенные»` };
    }
    case "TEMPLATE_UPDATED": {
      const before = templateBefore(entry.before)!;
      const template = await ctx.prisma.template.update({
        where: { id: entry.entityId! },
        data: { ...before, updatedById: request.currentUser!.userId },
        select: { name: true },
      });
      await audit(ctx, request, {
        serverId,
        action: "TEMPLATE_RESTORED",
        entity: "template",
        entityId: entry.entityId,
        summary: `Шаблон «${template.name}» возвращён к виду до правки`,
        after: { revertOf: entry.id, fields: Object.keys(before) },
      });
      return { message: `Шаблон «${template.name}» возвращён к прежнему виду` };
    }
    case "TEMPLATE_DELETED": {
      const copy = templateCopy(entry.before)!;
      const created = await ctx.prisma.template.create({
        data: { ...copy.template, createdById: request.currentUser!.userId, updatedById: request.currentUser!.userId },
        select: { id: true, name: true },
      });
      const relinked = copy.nodeIds.length
        ? await ctx.prisma.flowNode.updateMany({ where: { id: { in: copy.nodeIds }, templateId: null }, data: { templateId: created.id } })
        : { count: 0 };
      await audit(ctx, request, {
        serverId,
        action: "TEMPLATE_RESTORED",
        entity: "template",
        entityId: created.id,
        summary: `Восстановлен шаблон «${created.name}»`,
        after: { revertOf: entry.id, relinkedNodes: relinked.count },
      });
      return { message: `Шаблон «${created.name}» восстановлен` };
    }
    case "FORM_DELETED": {
      const copy = readFormCopy(entry.before)!;
      const { notifyWebhook, forumWebhook, createdAt, fields, notifyMentions, forumMentions, ...rest } = copy;
      const notifyWebhookUrl = notifyWebhook ? openSecret(notifyWebhook, ctx.env.SESSION_SECRET!) : null;
      const forumWebhookUrl = forumWebhook ? openSecret(forumWebhook, ctx.env.SESSION_SECRET!) : null;
      await ctx.prisma.form.create({
        data: {
          ...rest,
          serverId,
          notifyWebhookUrl,
          forumWebhookUrl,
          fields: fields as never,
          notifyMentions: notifyMentions as never,
          forumMentions: forumMentions as never,
          createdAt: new Date(createdAt),
        },
      });
      await audit(ctx, request, {
        serverId,
        action: "FORM_RESTORED",
        entity: "form",
        entityId: copy.id,
        summary: `Восстановлена форма «${copy.title}»`,
        after: { revertOf: entry.id },
      });
      const webhookLost = (notifyWebhook && !notifyWebhookUrl) || (forumWebhook && !forumWebhookUrl);
      return {
        message: `Форма «${copy.title}» восстановлена, ответы не возвращаются`,
        ...(webhookLost ? { warning: `Форма «${copy.title}» восстановлена, но вебхук нужно указать заново` } : {}),
      };
    }
    case "SITE_DOCUMENT_DELETED": {
      const locked = asObject(entry.before)?.locked;
      await ctx.prisma.$executeRaw`
        UPDATE "site"."Document" SET "deletedAt" = NULL, "locked" = ${locked === true}, "version" = "version" + 1
         WHERE "id" = ${entry.entityId!} AND "deletedAt" IS NOT NULL`;
      const doc = (
        await ctx.prisma.$queryRaw<{ number: string | null; title: string }[]>`
          SELECT "documentNumber" AS "number", "title" FROM "site"."Document" WHERE "id" = ${entry.entityId!}`
      )[0];
      await audit(ctx, request, {
        serverId,
        action: "SITE_DOCUMENT_RESTORED",
        entity: "document",
        entityId: entry.entityId,
        summary: `${RESTORED_LABEL[entry.action]}${doc ? `: ${doc.number ?? "без номера"} «${doc.title}»` : ""}`,
        after: { revertOf: entry.id },
      });
      return { message: "Акт снова в реестре сайта" };
    }
    case "ECONOMY_PRICE_CLOSED": {
      const priceId = asObject(entry.before)?.priceId as string;
      await ctx.prisma.$executeRaw`
        UPDATE "payments"."service_prices" SET "effective_to" = NULL
         WHERE "id" = ${priceId}::uuid AND "server_id" = ${serverId}::uuid`;
      const name = String(asObject(entry.before)?.name ?? entry.entityId);
      await audit(ctx, request, {
        serverId,
        action: "ECONOMY_PRICE_RESTORED",
        entity: "service_price",
        entityId: entry.entityId,
        summary: `${RESTORED_LABEL[entry.action]}: «${name}»`,
        after: { revertOf: entry.id, priceId },
      });
      return { message: `«${name}» снова начисляется` };
    }
    case "CASE_UNASSIGNED": {
      const copy = asObject(entry.before)!.assignments as UnassignCopy;
      await ctx.prisma.caseAssignment.updateMany({
        where: { id: { in: copy.map((a) => a.id) }, caseId: entry.entityId! },
        data: { activeFlag: true, unassignedAt: null },
      });
      await ctx.sync.caseChanged(entry.entityId!);
      await audit(ctx, request, {
        serverId,
        action: "CASE_ASSIGNMENT_RESTORED",
        entity: "case",
        entityId: entry.entityId,
        summary: entry.summary?.includes(" снят с обращения ")
          ? entry.summary.replace(" снят с обращения ", " возвращён в обращение ")
          : RESTORED_LABEL[entry.action]!,
        after: { revertOf: entry.id, memberId: asObject(entry.after)?.memberId },
      });
      return { message: "Сотрудник снова в обращении" };
    }
    default: {
      if (!SNAPSHOT_ACTIONS.has(entry.action)) throw new AppError("Это действие нельзя отменить из журнала", "NOT_RESTORABLE", 400);
      const snapshot = readSnapshot(entry.before)!;
      const restored = await ctx.prisma.$transaction((tx) => restoreSnapshot(tx as never, snapshot));
      if (entry.action === "CASE_DELETED" && entry.entityId) await ctx.sync.caseChanged(entry.entityId).catch(() => undefined);
      await audit(ctx, request, {
        serverId,
        action: entry.action.replace(/_(DELETED|REMOVED|REVOKED)$/, "_RESTORED"),
        entity: entry.entity,
        entityId: entry.entityId,
        summary: `${RESTORED_LABEL[entry.action]}${entry.summary ? `: ${entry.summary.replace(/^[^:«]*[:]?\s*/, "")}` : ""}`,
        after: { revertOf: entry.id, rows: restored },
      });
      return { message: `${RESTORED_LABEL[entry.action]}` };
    }
  }
}

export async function deletionEventFor(ctx: AppContext, serverId: string, target: string): Promise<string | null> {
  const messageId = await ctx.recovery.artifactMessage(serverId, target).catch(() => null);
  if (!messageId) return null;
  const events = await ctx.prisma.auditLog.findMany({
    where: { serverId, action: "BOT_MESSAGE_DELETED", after: { path: ["messageId"], equals: messageId } },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true },
  });
  if (!events.length) return null;
  const reverted = await revertsFor(ctx, serverId, events.map((e) => e.id));
  return events.find((e) => !reverted.has(e.id))?.id ?? null;
}

export const DEV_RESTORABLE_ACTIONS = new Set(["AUDIT_ENTRY_DELETED", "AUDIT_ENTRY_EDITED"]);

type AuditRowCopy = {
  id: string;
  serverId: string | null;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  summary: string | null;
  origin: string;
  ipAddress: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
  editedAt: string | null;
  editedById: string | null;
};

const auditRowCopy = (value: unknown): AuditRowCopy | null => {
  const entry = asObject(value)?.entry as AuditRowCopy | undefined;
  return entry && typeof entry.id === "string" && typeof entry.action === "string" ? entry : null;
};

export async function describeDevRestore(ctx: AppContext, entries: AuditEntryForRestore[]): Promise<Map<string, RestoreInfo>> {
  const result = new Map<string, RestoreInfo>();
  const candidates = entries.filter((e) => DEV_RESTORABLE_ACTIONS.has(e.action) && !revertOfOf(e));
  const reverted = new Map<string, NonNullable<RestoreInfo["restored"]>>();
  if (candidates.length) {
    const rows = await ctx.prisma.auditLog.findMany({
      where: { serverId: null, OR: candidates.map((e) => ({ after: { path: ["revertOf"], equals: e.id } })) },
      select: { id: true, createdAt: true, after: true, actor: { select: { username: true, globalName: true, discordUserId: true, avatarUrl: true } } },
    });
    for (const row of rows) {
      const of = revertOfOf(row);
      if (of && !reverted.has(of)) reverted.set(of, { auditId: row.id, at: row.createdAt.toISOString(), actor: row.actor });
    }
  }
  for (const entry of candidates) {
    const info: RestoreInfo = { available: false, reason: null, scope: "developer", restored: reverted.get(entry.id) ?? null, revertOf: null };
    result.set(entry.id, info);
    if (info.restored) continue;
    if (entry.action === "AUDIT_ENTRY_DELETED") {
      const copy = auditRowCopy(entry.before);
      if (!copy) info.reason = "Копии записи нет";
      else if (await ctx.prisma.auditLog.findUnique({ where: { id: copy.id }, select: { id: true } })) info.reason = "Запись уже на месте";
      else info.available = true;
    } else {
      const was = asObject(entry.before)?.summary;
      const now = asObject(entry.after)?.summary;
      const row = entry.entityId ? await ctx.prisma.auditLog.findUnique({ where: { id: entry.entityId }, select: { summary: true } }) : null;
      if (typeof was !== "string") info.reason = "Прежнего описания нет";
      else if (!row) info.reason = "Записи больше нет";
      else if (row.summary !== now) info.reason = "Описание с тех пор снова меняли";
      else info.available = true;
    }
  }
  return result;
}

export async function restoreDevEntry(ctx: AppContext, request: FastifyRequest, auditId: string): Promise<{ message: string }> {
  const entry = await ctx.prisma.auditLog.findFirst({
    where: { id: auditId, serverId: null },
    select: { id: true, action: true, entityId: true, before: true, after: true },
  });
  if (!entry || !DEV_RESTORABLE_ACTIONS.has(entry.action)) throw new AppError("Это действие нельзя отменить", "NOT_RESTORABLE", 400);
  const info = (await describeDevRestore(ctx, [entry])).get(entry.id)!;
  if (info.restored) throw new AppError("Уже восстановлено", "ALREADY_RESTORED", 409);
  if (!info.available) throw new AppError(info.reason ?? "Вернуть нельзя", "NOT_RESTORABLE", 409);

  if (entry.action === "AUDIT_ENTRY_DELETED") {
    const copy = auditRowCopy(entry.before)!;
    await ctx.prisma.auditLog.create({
      data: {
        ...copy,
        before: (copy.before ?? undefined) as never,
        after: (copy.after ?? undefined) as never,
        createdAt: new Date(copy.createdAt),
        editedAt: copy.editedAt ? new Date(copy.editedAt) : null,
      },
    });
    await audit(ctx, request, {
      serverId: null,
      action: "AUDIT_ENTRY_RESTORED",
      entity: "audit",
      entityId: copy.id,
      summary: `Восстановлена запись журнала «${copy.summary ?? copy.action}»`,
      after: { revertOf: entry.id },
    });
    return { message: "Запись журнала восстановлена" };
  }

  const was = asObject(entry.before)!.summary as string;
  await ctx.prisma.auditLog.update({ where: { id: entry.entityId! }, data: { summary: was } });
  await audit(ctx, request, {
    serverId: null,
    action: "AUDIT_ENTRY_RESTORED",
    entity: "audit",
    entityId: entry.entityId,
    summary: `Возвращено прежнее описание записи журнала: «${was}»`,
    after: { revertOf: entry.id },
  });
  return { message: "Прежнее описание записи возвращено" };
}
