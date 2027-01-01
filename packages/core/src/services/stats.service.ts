export type StatKind = "NEUTRAL" | "ACCEPTED" | "RESOLVED" | "REJECTED";

export const STAT_KIND_LABELS: Record<StatKind, string> = {
  NEUTRAL: "В работе",
  ACCEPTED: "Принято",
  RESOLVED: "Рассмотрено",
  REJECTED: "Отклонено",
};

export interface StatsTotals {
  received: number;
  accepted: number;
  resolved: number;
  rejected: number;
  open: number;
}

export interface JudgeCase {
  id: string;
  title: string;
  url: string;
  status: string;
  statusColor: string;
  statusStage?: string | null;
  decidedAt: string | null;
}

export interface JudgeStats {
  memberId: string;
  discordUserId: string;
  displayName: string;
  assigned: number;
  resolved: number;
  rejected: number;
  decidedCases: JudgeCase[];
  openCases: JudgeCase[];
}

export interface StatsPeriod {
  from: string;
  to: string;
}

export interface StatsSnapshot {
  period: StatsPeriod;
  totals: StatsTotals;
  judges: JudgeStats[];
  byStatus: { name: string; color: string; stage?: string; count: number }[];
}

export interface PublishedReport extends StatsSnapshot {
  title: string;
  showJudgeCases?: boolean;
  publishedAt: string;
  cases: {
    title: string;
    url: string;
    status: string;
    judges: string[];
  }[];
}

export function periodBounds(kind: "week" | "month", now: Date): { from: Date; to: Date } {
  const from = new Date(now);
  if (kind === "week") from.setDate(from.getDate() - 7);
  else from.setMonth(from.getMonth() - 1);

  return { from, to: now };
}
