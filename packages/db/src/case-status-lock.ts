import { AppError } from "@court/shared";

export class CaseStatusConflict extends AppError {
  constructor(caseId: string) {
    super(
      "Статус обращения только что изменили в другом месте. Обновите страницу и повторите.",
      "CASE_STATUS_CONFLICT",
      409,
      { caseId },
    );
  }
}

interface RawExecutor {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}

export interface LockedCaseStatus {
  statusId: string | null;
  statKind: "NEUTRAL" | "ACCEPTED" | "RETURNED" | "RESOLVED" | "REJECTED" | null;
}

export async function lockCaseStatus(tx: RawExecutor, caseId: string): Promise<LockedCaseStatus | null> {
  const rows = await tx.$queryRaw<{ status_id: string | null; stat_kind: LockedCaseStatus["statKind"] }[]>`
    SELECT c."status_id"::text AS "status_id", s."stat_kind"::text AS "stat_kind"
      FROM "moderation"."cases" c
      LEFT JOIN "moderation"."case_statuses" s ON s."id" = c."status_id"
     WHERE c."id" = ${caseId}::uuid
       FOR UPDATE OF c`;
  const row = rows[0];
  return row ? { statusId: row.status_id ?? null, statKind: row.stat_kind ?? null } : null;
}

// Статус не поменялся (409).
export async function assertCaseStatusUnchanged(
  tx: RawExecutor,
  caseId: string,
  expectedStatusId: string | null,
): Promise<LockedCaseStatus> {
  const current = await lockCaseStatus(tx, caseId);
  if (!current || current.statusId !== (expectedStatusId ?? null)) throw new CaseStatusConflict(caseId);
  return current;
}
