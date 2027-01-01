import type { PrismaClient } from "./generated/client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Истечение ордеров. Запись о нём видна только в журнале среды разработчика.
export async function expireWarrants(prisma: Pick<PrismaClient, "warrant" | "auditLog" | "server">, now = new Date()): Promise<number> {
  const expired = await prisma.warrant.updateManyAndReturn({
    where: { status: "ACTIVE", expiresAt: { lt: now } },
    data: { status: "EXPIRED", version: { increment: 1 } },
    select: { id: true, number: true, subject: true, serverId: true, expiresAt: true },
  });
  if (!expired.length) return 0;

  const serverIds = [...new Set(expired.flatMap((row) => (row.serverId && UUID.test(row.serverId) ? [row.serverId] : [])))];
  const servers = serverIds.length ? await prisma.server.findMany({ where: { id: { in: serverIds } }, select: { id: true } }) : [];
  const known = new Set(servers.map((server) => server.id));

  await prisma.auditLog.createMany({
    data: expired.map((row) => ({
      serverId: row.serverId && known.has(row.serverId) ? row.serverId : null,
      action: "SITE_WARRANT_EXPIRED",
      entity: "warrant",
      entityId: row.id,
      summary: `Истёк срок ордера ${row.number} — ${row.subject}`.slice(0, 500),
      origin: "worker",
      before: { status: "ACTIVE" },
      after: { status: "EXPIRED", expiresAt: row.expiresAt?.toISOString() ?? null },
    })),
  });
  return expired.length;
}
