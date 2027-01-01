export interface KpiInput {
  totalClaims: number;
  judgeClaims: number;
  accepted: number;
  returned: number;
  rejected: number;
  averageDays: number;
  normDays: number;
}

export interface KpiWeights {
  load: number;
  accept: number;
  time: number;
}

export const DEFAULT_KPI_WEIGHTS: KpiWeights = { load: 0.3, accept: 0.4, time: 0.3 };

export interface KpiResult {
  value: number | null;
  percent: number | null;
  load: number | null;
  accept: number | null;
  time: number | null;
  weights: KpiWeights;
  reason: KpiUnavailableReason | null;
}

export type KpiUnavailableReason =
  | "no-claims-in-period"
  | "no-claims-for-judge"
  | "no-resolution-time";

export function normalizeWeights(weights: Partial<KpiWeights> | null | undefined): KpiWeights {
  const load = finite(weights?.load);
  const accept = finite(weights?.accept);
  const time = finite(weights?.time);

  if (load === null || accept === null || time === null) return DEFAULT_KPI_WEIGHTS;
  if (load < 0 || accept < 0 || time < 0) return DEFAULT_KPI_WEIGHTS;

  const sum = load + accept + time;
  if (sum <= 0) return DEFAULT_KPI_WEIGHTS;

  return { load: load / sum, accept: accept / sum, time: time / sum };
}

// Расчёт KPI.
export function calculateKpi(
  input: KpiInput,
  weights: Partial<KpiWeights> | null = DEFAULT_KPI_WEIGHTS,
): KpiResult {
  const applied = normalizeWeights(weights);
  const empty = (reason: KpiUnavailableReason): KpiResult => ({
    value: null,
    percent: null,
    load: null,
    accept: null,
    time: null,
    weights: applied,
    reason,
  });

  const totalClaims = count(input.totalClaims);
  const judgeClaims = count(input.judgeClaims);

  if (totalClaims === 0) return empty("no-claims-in-period");
  if (judgeClaims === 0) return empty("no-claims-for-judge");

  const load = ratio(judgeClaims / totalClaims);

  const accept = ratio(count(input.accepted) / judgeClaims);

  const averageDays = positive(input.averageDays);
  const normDays = positive(input.normDays);
  if (averageDays === null || normDays === null) return empty("no-resolution-time");

  const time = Math.min(ratio(normDays / averageDays), MAX_TIME_RATIO);

  const value = round3(applied.load * load + applied.accept * accept + applied.time * time);

  return {
    value,
    percent: Math.round(value * 1000) / 10,
    load,
    accept,
    time,
    weights: applied,
    reason: null,
  };
}

// Рейтинг.
export function rankByKpi<T extends { memberId: string; displayName: string; kpi: KpiResult }>(
  rows: T[],
): (T & { rank: number | null })[] {
  const ranked = [...rows].sort((a, b) => {
    const left = a.kpi.value;
    const right = b.kpi.value;

    if (left === null && right === null) return a.displayName.localeCompare(b.displayName, "ru");
    if (left === null) return 1;
    if (right === null) return -1;
    if (left !== right) return right - left;

    return a.displayName.localeCompare(b.displayName, "ru");
  });

  let position = 0;
  return ranked.map((row) => ({
    ...row,
    rank: row.kpi.value === null ? null : ++position,
  }));
}

const MAX_TIME_RATIO = 2;

const ratio = (value: number): number => Math.round(value * 100) / 100;

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const count = (value: unknown): number => {
  const parsed = finite(value);
  return parsed === null || parsed < 0 ? 0 : parsed;
};

const positive = (value: unknown): number | null => {
  const parsed = finite(value);
  return parsed === null || parsed <= 0 ? null : parsed;
};
