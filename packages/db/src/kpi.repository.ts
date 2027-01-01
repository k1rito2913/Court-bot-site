import type { SqlExecutor } from "./sql-executor";

export interface JudgeKpiCounters {
  memberId: string;
  displayName: string;
  judgeClaims: number;
  accepted: number;
  returned: number;
  rejected: number;
  resolved: number;
  averageDays: number;
}

export interface KpiPeriodCounters {
  totalClaims: number;
  judges: JudgeKpiCounters[];
}

export class SqlKpiRepository {
  constructor(private readonly sql: SqlExecutor) {}

  async counters(serverId: string, from: Date, to: Date): Promise<KpiPeriodCounters> {
    const base = `
      WITH assignments AS (
        SELECT DISTINCT ON (a.case_id, a.member_id)
               a.case_id, a.member_id, a.assigned_at
          FROM case_assignments a
          JOIN cases c ON c.id = a.case_id
          LEFT JOIN case_statuses st ON st.id = c.status_id
         WHERE c.server_id = $1
           AND a.role = 'JUDGE'
           AND a.assigned_at >= $2
           AND a.assigned_at < $3
           AND (
             a.active_flag IS TRUE
             OR ((st.is_terminal IS TRUE OR st.stat_kind IN ('RESOLVED', 'REJECTED')) AND c.status_changed_at IS NOT NULL AND a.unassigned_at >= c.status_changed_at)
           )
         ORDER BY a.case_id, a.member_id, a.assigned_at ASC
      )
    `;

    const totals = await this.sql.query<{ total: string }>(
      `${base}
       SELECT COUNT(DISTINCT case_id)::text AS total FROM assignments`,
      [serverId, from, to],
    );

    const rows = await this.sql.query<{
      member_id: string;
      display_name: string | null;
      username: string | null;
      judge_claims: string;
      accepted: string;
      returned: string;
      rejected: string;
      resolved: string;
      average_days: string | null;
    }>(
      `${base}
       SELECT a.member_id,
              m.display_name,
              u.username,
              COUNT(*)::text AS judge_claims,
              -- N_accepted: принято к судопроизводству. Рассмотренное дело
              -- тоже когда-то было принято, поэтому RESOLVED входит сюда
              COUNT(*) FILTER (WHERE s.stat_kind IN ('ACCEPTED', 'RESOLVED'))::text AS accepted,
              -- N_returned: оставлено без движения. Раньше сюда попадало всё,
              -- по чему решения ещё нет, — дело в работе выдавалось за
              -- возвращённое, и число в отчёте не имело отношения к смыслу
              COUNT(*) FILTER (WHERE s.stat_kind = 'RETURNED')::text AS returned,
              COUNT(*) FILTER (WHERE s.stat_kind = 'REJECTED')::text AS rejected,
              COUNT(*) FILTER (WHERE s.stat_kind = 'RESOLVED')::text AS resolved,
              AVG(
                EXTRACT(EPOCH FROM (c.status_changed_at - a.assigned_at)) / 86400
              ) FILTER (
                WHERE s.stat_kind = 'RESOLVED'
                  AND c.status_changed_at IS NOT NULL
                  AND c.status_changed_at >= a.assigned_at
              )::text AS average_days
         FROM assignments a
         JOIN cases c ON c.id = a.case_id
         JOIN server_members m ON m.id = a.member_id
         JOIN users u ON u.id = m.user_id
         LEFT JOIN case_statuses s ON s.id = c.status_id
        GROUP BY a.member_id, m.display_name, u.username`,
      [serverId, from, to],
    );

    return {
      totalClaims: Number(totals[0]?.total ?? 0),
      judges: rows.map((row) => ({
        memberId: row.member_id,
        displayName: row.display_name ?? row.username ?? "—",
        judgeClaims: Number(row.judge_claims),
        accepted: Number(row.accepted),
        returned: Number(row.returned),
        rejected: Number(row.rejected),
        resolved: Number(row.resolved),
        averageDays: row.average_days === null ? 0 : Number(row.average_days),
      })),
    };
  }
}
