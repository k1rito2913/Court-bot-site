import {
  canManageAccess,
  deputyPermissionsOf,
  grantableDeputyPermissions,
  normalizeDeputyPermissions,
  plainExtraScopes,
  storeDeputyPermissions,
  type AccessGrant,
  type AccessRole,
  type DeputyPermission,
} from "@court/core";
import type { PrismaClient } from "./generated/client";

type Snapshot = { role: AccessRole; permissions?: DeputyPermission[] };

export type AccessChange =
  | { ok: true; changed: boolean; userId: string; before: Snapshot | null; after: Snapshot | null }
  | { ok: false; reason: string; code: "FORBIDDEN" | "NOT_FOUND" };

type Db = Pick<PrismaClient, "permission">;

const snapshot = (role: AccessRole, scopes: unknown): Snapshot =>
  role === "DEPUTY_LEADER" ? { role, permissions: deputyPermissionsOf(scopes) } : { role };

const sameSnapshot = (a: Snapshot | null, b: Snapshot | null): boolean =>
  a?.role === b?.role && (a?.permissions ?? []).join(",") === (b?.permissions ?? []).join(",");

// Выдача доступа.
export async function grantAccess(
  db: Db,
  input: {
    serverId: string;
    actor: AccessGrant;
    actorUserId?: string;
    targetUserId: string;
    role: AccessRole;
    permissions?: readonly string[];
    scopes?: string[];
  },
): Promise<AccessChange> {
  if (input.actorUserId && input.actorUserId === input.targetUserId && input.actor.role !== "DEVELOPER") {
    return { ok: false, code: "FORBIDDEN", reason: "Свой собственный доступ менять нельзя" };
  }
  const where = { serverId_userId: { serverId: input.serverId, userId: input.targetUserId } };
  const existing = await db.permission.findUnique({ where, select: { role: true, scopes: true } });
  if (existing && !canManageAccess(input.actor, { role: existing.role as AccessRole, extraScopes: existing.scopes })) {
    return { ok: false, code: "FORBIDDEN", reason: "У пользователя права не ниже ваших" };
  }

  let scopes: string[];
  if (input.role === "DEPUTY_LEADER") {
    const allowed = grantableDeputyPermissions(input.actor);
    const keepExisting = input.permissions === undefined && existing?.role === "DEPUTY_LEADER";
    const wanted = keepExisting
      ? deputyPermissionsOf(existing!.scopes)
      : input.permissions === undefined
        ? allowed
        : normalizeDeputyPermissions(input.permissions);
    const excess = wanted.filter((p) => !allowed.includes(p));
    if (excess.length && !keepExisting) {
      return { ok: false, code: "FORBIDDEN", reason: "Нельзя выдать заместителю права, которых нет у вас самих" };
    }
    const base = existing ? plainExtraScopes(existing.scopes) : [];
    scopes = storeDeputyPermissions(wanted, [...base, ...(input.scopes ?? [])]);
  } else {
    scopes = input.scopes ?? (existing ? plainExtraScopes(existing.scopes) : []);
  }

  if (!canManageAccess(input.actor, { role: input.role, extraScopes: scopes })) {
    return { ok: false, code: "FORBIDDEN", reason: "Выдавать можно только роли ниже своей" };
  }

  await db.permission.upsert({
    where,
    update: { role: input.role, scopes },
    create: { serverId: input.serverId, userId: input.targetUserId, role: input.role, scopes },
  });
  const before = existing ? snapshot(existing.role as AccessRole, existing.scopes) : null;
  const after = snapshot(input.role, scopes);
  return { ok: true, changed: !sameSnapshot(before, after), userId: input.targetUserId, before, after };
}

// Снятие доступа.
export async function revokeAccess(
  db: Db,
  input: { serverId: string; actor: AccessGrant; actorUserId?: string; targetUserId: string },
): Promise<AccessChange> {
  const where = { serverId_userId: { serverId: input.serverId, userId: input.targetUserId } };
  const existing = await db.permission.findUnique({ where, select: { role: true, scopes: true } });
  if (!existing) return { ok: false, code: "NOT_FOUND", reason: "У пользователя нет выданного доступа" };
  if (input.actorUserId && input.actorUserId === input.targetUserId && input.actor.role !== "DEVELOPER") {
    return { ok: false, code: "FORBIDDEN", reason: "Свой собственный доступ снять нельзя" };
  }
  const role = existing.role as AccessRole;
  if (!canManageAccess(input.actor, { role, extraScopes: existing.scopes })) {
    return { ok: false, code: "FORBIDDEN", reason: "Нельзя отобрать доступ у того, у кого прав не меньше ваших" };
  }
  const removed = await db.permission.deleteMany({ where: { serverId: input.serverId, userId: input.targetUserId } });
  return { ok: true, changed: removed.count > 0, userId: input.targetUserId, before: snapshot(role, existing.scopes), after: null };
}

export interface ReplacedLeader {
  userId: string;
  rows: Record<string, unknown>[];
}

// Смена лидера.
export async function grantAccessReplacingLeader(
  prisma: PrismaClient,
  input: Parameters<typeof grantAccess>[1],
): Promise<{ result: AccessChange; replaced: ReplacedLeader[] }> {
  return prisma.$transaction(async (tx) => {
    if (input.role === "LEADER") {
      await tx.$queryRaw`SELECT 1 AS "ok" FROM pg_advisory_xact_lock(hashtext(${`leader:${input.serverId}`}))`;
    }

    const previous =
      input.role === "LEADER"
        ? await tx.permission.findMany({
            where: { serverId: input.serverId, role: "LEADER", userId: { not: input.targetUserId } },
            select: { userId: true },
          })
        : [];

    const replaced: ReplacedLeader[] = [];
    for (const row of previous) {
      const rows = (
        await tx.$queryRaw<{ row: Record<string, unknown> }[]>`
          SELECT to_jsonb(t) AS "row" FROM "admin"."permissions" t
           WHERE t."server_id" = ${input.serverId}::uuid AND t."user_id" = ${row.userId}::uuid`
      ).map((r) => r.row);
      const revoked = await revokeAccess(tx, { serverId: input.serverId, actor: input.actor, targetUserId: row.userId });
      // Откат всего.
      if (!revoked.ok) throw new GrantRefused(revoked);
      replaced.push({ userId: row.userId, rows });
    }

    const result = await grantAccess(tx, input);
    if (!result.ok) throw new GrantRefused(result);
    return { result, replaced };
  }).catch((err: unknown) => {
    if (err instanceof GrantRefused) return { result: err.change, replaced: [] };
    throw err;
  });
}

class GrantRefused extends Error {
  constructor(readonly change: AccessChange) {
    super("grant refused");
  }
}
