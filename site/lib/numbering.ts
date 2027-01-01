import crypto from "crypto";
import type { Prisma } from "@court/db/client";

export type NumberingTx = Prisma.TransactionClient;

const LOCK_NAMESPACE = 0x5ac0;

function lockKey(scope: string) {
  return crypto.createHash("sha1").update(scope).digest().readInt32BE(0);
}

// Блокировка серии номеров.
async function lockSeries(tx: NumberingTx, scope: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE}::int, ${lockKey(scope)}::int)`;
}

// Сравниваем числом, а не строкой.
export function highestInSeries(values: (string | null)[], prefix: string) {
  let max = 0;
  for (const value of values) {
    if (!value || !value.startsWith(prefix)) continue;
    const tail = value.slice(prefix.length);
    if (/^\d+$/.test(tail)) max = Math.max(max, Number(tail));
  }
  return max;
}

// Номер доказательства.
export async function nextExhibitNumber(tx: NumberingTx, caseId: string) {
  await lockSeries(tx, `exhibit:${caseId}`);
  const rows = await tx.evidenceItem.findMany({ where: { caseId, exhibit: { startsWith: "E-" } }, select: { exhibit: true } });
  return `E-${String(highestInSeries(rows.map((row) => row.exhibit), "E-") + 1).padStart(2, "0")}`;
}

export async function claimExhibitNumber(tx: NumberingTx, caseId: string, exhibit: string) {
  await lockSeries(tx, `exhibit:${caseId}`);
  const taken = await tx.evidenceItem.findFirst({ where: { caseId, exhibit }, select: { id: true } });
  return taken ? null : exhibit;
}
