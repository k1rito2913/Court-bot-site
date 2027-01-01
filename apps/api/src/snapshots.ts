import type { PrismaClient } from "@court/db";

// Снимки строк для восстановления.
export const SNAPSHOT_TABLES = {
  bonus_payouts: '"payments"."bonus_payouts"',
  bonus_shares: '"payments"."bonus_shares"',
  financial_operations: '"payments"."financial_operations"',
  stats_reports: '"moderation"."stats_reports"',
  permissions: '"admin"."permissions"',
  site_documents: '"site"."Document"',
  site_persons: '"site"."Person"',
  site_templates: '"site"."Template"',
  site_warrants: '"site"."Warrant"',
  site_evidence: '"site"."EvidenceItem"',
  site_parties: '"site"."CaseParty"',
  cases: '"moderation"."cases"',
  case_participants: '"moderation"."case_participants"',
  case_messages: '"moderation"."case_messages"',
  case_assignments: '"moderation"."case_assignments"',
  case_events: '"moderation"."case_events"',
  deadlines: '"moderation"."deadlines"',
  status_approvals: '"moderation"."status_approvals"',
} as const;

export type SnapshotTable = keyof typeof SNAPSHOT_TABLES;
export type RowSnapshot = { table: SnapshotTable; rows: Record<string, unknown>[] }[];

type Db = Pick<PrismaClient, "$queryRawUnsafe" | "$executeRawUnsafe">;

export async function captureRows(db: Db, table: SnapshotTable, column: string, values: string[]): Promise<Record<string, unknown>[]> {
  if (!values.length) return [];
  if (!/^[a-zA-Z_]+$/.test(column)) throw new Error(`Недопустимый столбец снимка: ${column}`);
  const rows = await db.$queryRawUnsafe<{ row: Record<string, unknown> }[]>(
    `SELECT to_jsonb(t) AS row FROM ${SNAPSHOT_TABLES[table]} t WHERE t."${column}"::text = ANY($1::text[])`,
    values,
  );
  return rows.map((r) => r.row);
}

export function readSnapshot(value: unknown): RowSnapshot | null {
  const snapshot = (value as { snapshot?: unknown } | null)?.snapshot;
  if (!Array.isArray(snapshot) || snapshot.length === 0) return null;
  for (const group of snapshot) {
    if (!group || typeof group !== "object") return null;
    const { table, rows } = group as { table?: unknown; rows?: unknown };
    if (typeof table !== "string" || !(table in SNAPSHOT_TABLES) || !Array.isArray(rows)) return null;
  }
  return snapshot as RowSnapshot;
}

export async function snapshotPresent(db: Db, snapshot: RowSnapshot): Promise<boolean> {
  const main = snapshot[0]!;
  const ids = main.rows.map((row) => String(row.id ?? "")).filter(Boolean);
  if (!ids.length) return false;
  const found = await captureRows(db, main.table, "id", ids);
  return found.length > 0;
}

type ForeignKey = { column: string; refTable: string; refColumn: string; nullable: boolean };

async function foreignKeys(db: Db, table: SnapshotTable): Promise<ForeignKey[]> {
  const [schema, name] = SNAPSHOT_TABLES[table].split(".").map((part) => part.replace(/"/g, "")) as [string, string];
  return db.$queryRawUnsafe<ForeignKey[]>(
    `SELECT a.attname AS "column",
            format('%I.%I', rn.nspname, rc.relname) AS "refTable",
            ra.attname AS "refColumn",
            NOT a.attnotnull AS "nullable"
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_namespace tn ON tn.oid = t.relnamespace
       JOIN pg_class rc ON rc.oid = c.confrelid
       JOIN pg_namespace rn ON rn.oid = rc.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       JOIN pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = c.confkey[1]
      WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND tn.nspname = $1 AND t.relname = $2`,
    schema,
    name,
  );
}

const quoted = (table: SnapshotTable) => SNAPSHOT_TABLES[table].replace(/"/g, "");

export type SnapshotPlan = {
  snapshot: RowSnapshot;
  dropped: number;
  cleared: string[];
  blocked: string | null;
};

// Подготовка снимка к возврату.
export async function planSnapshotRestore(db: Db, snapshot: RowSnapshot): Promise<SnapshotPlan> {
  const present = new Map<string, Set<string>>();
  const mark = (table: string, column: string, value: unknown) => {
    const key = `${table}.${column}`;
    if (!present.has(key)) present.set(key, new Set());
    present.get(key)!.add(String(value));
  };
  const plan: SnapshotPlan = { snapshot: [], dropped: 0, cleared: [], blocked: null };

  for (const [index, group] of snapshot.entries()) {
    const keys = await foreignKeys(db, group.table);
    const rows: Record<string, unknown>[] = [];
    for (const original of group.rows) {
      const row = { ...original };
      let keep = true;
      for (const fk of keys) {
        const value = row[fk.column];
        if (value === null || value === undefined) continue;
        if (present.get(`${fk.refTable}.${fk.refColumn}`)?.has(String(value))) continue;
        const found = await db.$queryRawUnsafe<{ ok: number }[]>(
          `SELECT 1 AS ok FROM ${fk.refTable.split(".").map((part) => `"${part}"`).join(".")} WHERE "${fk.refColumn}"::text = $1 LIMIT 1`,
          String(value),
        );
        if (found.length) {
          mark(fk.refTable, fk.refColumn, value);
          continue;
        }
        if (fk.nullable) {
          row[fk.column] = null;
          if (!plan.cleared.includes(fk.column)) plan.cleared.push(fk.column);
          continue;
        }
        keep = false;
        if (index === 0) plan.blocked = `Связанная запись удалена (${fk.column}) — вернуть нельзя`;
        break;
      }
      if (!keep) {
        plan.dropped += 1;
        continue;
      }
      rows.push(row);
      for (const [column, value] of Object.entries(row)) if (value !== null && value !== undefined) mark(quoted(group.table), column, value);
    }
    if (plan.blocked) return plan;
    plan.snapshot.push({ table: group.table, rows });
  }
  return plan;
}

export async function restoreSnapshot(db: Db, snapshot: RowSnapshot): Promise<number> {
  const plan = await planSnapshotRestore(db, snapshot);
  if (plan.blocked) throw new Error(plan.blocked);
  let restored = 0;
  for (const group of plan.snapshot) {
    const table = SNAPSHOT_TABLES[group.table];
    for (const row of group.rows) {
      restored += await db.$executeRawUnsafe(
        `INSERT INTO ${table} SELECT * FROM jsonb_populate_record(NULL::${table}, $1::jsonb) ON CONFLICT DO NOTHING`,
        JSON.stringify(row),
      );
    }
  }
  return restored;
}

// Снимок обращения.
export async function caseSnapshot(db: Db, caseId: string): Promise<RowSnapshot> {
  const groups: [SnapshotTable, string][] = [
    ["cases", "id"],
    ["case_participants", "case_id"],
    ["case_messages", "case_id"],
    ["case_assignments", "case_id"],
    ["case_events", "case_id"],
    ["deadlines", "case_id"],
    ["status_approvals", "case_id"],
  ];
  const snapshot: RowSnapshot = [];
  for (const [table, column] of groups) {
    const rows = await captureRows(db, table, column, [caseId]);
    if (rows.length || table === "cases") snapshot.push({ table, rows });
  }
  return snapshot;
}
