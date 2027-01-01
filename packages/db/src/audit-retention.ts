interface Executor {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}

export const DEFAULT_AUDIT_TECH_RETENTION_DAYS = 90;

export async function purgeTechnicalAuditLogs(
  prisma: Executor,
  days: number = DEFAULT_AUDIT_TECH_RETENTION_DAYS,
  batch = 5_000,
): Promise<number> {
  const before = new Date(Date.now() - days * 86_400_000);
  let total = 0;
  for (let i = 0; i < 200; i++) {
    const removed = await prisma.$executeRawUnsafe(
      `DELETE FROM "admin"."audit_logs"
        WHERE "id" IN (
          SELECT "id" FROM "admin"."audit_logs"
           WHERE "created_at" < $1
             AND ("action" LIKE '% /api/%' OR "action" = 'BOT_INTERACTION')
             AND ("after" IS NULL OR "after"->>'revertOf' IS NULL)
           LIMIT $2)`,
      before,
      batch,
    );
    total += removed;
    if (removed < batch) break;
  }
  return total;
}
