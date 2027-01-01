import { prisma } from "@/lib/prisma";

// Копия строки перед удалением.
const TABLES = {
  site_persons: '"site"."Person"',
  site_templates: '"site"."Template"',
  site_warrants: '"site"."Warrant"',
  site_evidence: '"site"."EvidenceItem"',
  site_parties: '"site"."CaseParty"',
} as const;

export type SiteSnapshotTable = keyof typeof TABLES;

export async function snapshotRows(table: SiteSnapshotTable, id: string) {
  try {
    const rows = await prisma.$queryRawUnsafe<{ row: Record<string, unknown> }[]>(
      `SELECT to_jsonb(t) AS row FROM ${TABLES[table]} t WHERE t."id"::text = $1`,
      id,
    );
    return { snapshot: [{ table, rows: rows.map((r) => r.row) }] };
  } catch {
    return undefined;
  }
}
