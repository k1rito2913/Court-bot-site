import type { Prisma } from "@court/db/client";
import { botPrisma } from "@/lib/bot/runtime";
import type { Viewer } from "@/lib/access";

// Журнал действий с сайта.
export async function botAudit(
  viewer: Viewer,
  entry: { action: string; entity: string; entityId?: string | null; summary: string; before?: unknown; after?: unknown },
) {
  try {
    const { summary, serverId } = await withCaseTitle(entry);
    await botPrisma().auditLog.create({
      data: {
        serverId: serverId ?? viewer.serverId,
        actorId: viewer.userId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        summary,
        actorRole: viewer.botRole ?? "JUDGE",
        origin: "site",
        ...(entry.before === undefined ? {} : { before: entry.before as Prisma.InputJsonValue }),
        ...(entry.after === undefined ? {} : { after: entry.after as Prisma.InputJsonValue }),
      },
    });
  } catch (error) {
    console.warn("[site] audit:", error instanceof Error ? error.message : error);
  }
}

const EDIT_SESSION_MS = 10 * 60_000;

// Правки одного автора за 10 минут обновляют одну запись: «было» остаётся от первой правки.
export async function botAuditSession(
  viewer: Viewer,
  entry: { action: string; entity: string; entityId: string; summary: string; before: unknown; after: unknown },
) {
  try {
    const recent = await botPrisma().auditLog.findFirst({
      where: { action: entry.action, entityId: entry.entityId, actorId: viewer.userId, createdAt: { gte: new Date(Date.now() - EDIT_SESSION_MS) } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (!recent) return await botAudit(viewer, entry);
    await botPrisma().auditLog.update({
      where: { id: recent.id },
      data: { summary: entry.summary, after: entry.after as Prisma.InputJsonValue },
    });
  } catch (error) {
    console.warn("[site] audit:", error instanceof Error ? error.message : error);
  }
}

async function withCaseTitle(entry: { entity: string; entityId?: string | null; summary: string }): Promise<{ summary: string; serverId: string | null }> {
  if (entry.entity !== "case" || !entry.entityId) return { summary: entry.summary, serverId: null };
  try {
    const row = await botPrisma().case.findUnique({ where: { id: entry.entityId }, select: { title: true, serverId: true } });
    const serverId: string | null = row?.serverId ?? null;
    const title = row?.title?.trim();
    if (!title || entry.summary.includes(title)) return { summary: entry.summary, serverId };
    return { summary: `${entry.summary.replace(/\s+по обращению$/, "")} (обращение «${title}»)`, serverId };
  } catch {
    return { summary: entry.summary, serverId: null };
  }
}
