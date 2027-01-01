import type { Cents, FinancialOperationType } from "../ports";

// Финансовая отчётность.

export type PeriodKind = "today" | "day" | "week" | "month" | "custom";

export interface Period {
  kind: PeriodKind;
  from: Date;
  to: Date;
}

export function resolvePeriod(
  kind: Exclude<PeriodKind, "custom">,
  now: Date,
  offsetMinutes = 0,
): Period {
  const shifted = new Date(now.getTime() + offsetMinutes * 60_000);

  const startOfDay = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()),
  );

  const back = (value: Date): Date => new Date(value.getTime() - offsetMinutes * 60_000);

  if (kind === "today" || kind === "day") {
    const to = new Date(startOfDay);
    to.setUTCDate(to.getUTCDate() + 1);
    return { kind, from: back(startOfDay), to: back(to) };
  }

  if (kind === "week") {
    const weekday = (shifted.getUTCDay() + 6) % 7;
    const from = new Date(startOfDay);
    from.setUTCDate(from.getUTCDate() - weekday);
    const to = new Date(from);
    to.setUTCDate(to.getUTCDate() + 7);
    return { kind, from: back(from), to: back(to) };
  }

  const from = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1));
  const to = new Date(from);
  to.setUTCMonth(to.getUTCMonth() + 1);
  return { kind, from: back(from), to: back(to) };
}

export function customPeriod(from: Date, to: Date): Period {
  return from <= to
    ? { kind: "custom", from, to }
    : { kind: "custom", from: to, to: from };
}

export interface ReportableOperation {
  type: FinancialOperationType;
  status: "POSTED" | "REVERSED";
  memberId: string | null;
  amountTotal: Cents;
  amountOrganization: Cents;
  amountEmployee: Cents;
  occurredAt: Date;
}

export interface EmployeeIncome {
  memberId: string;
  income: Cents;
  bonus: Cents;
  operations: number;
  byType: Record<FinancialOperationType, Cents>;
}

export interface EconomyReport {
  period: Period;
  totalIncome: Cents;
  organizationIncome: Cents;
  employeeIncome: Cents;
  bonusPaid: Cents;
  byType: Record<FinancialOperationType, { amount: Cents; operations: number }>;
  operations: number;
  averageOperation: Cents;
  employees: EmployeeIncome[];
}

const TYPES: FinancialOperationType[] = [
  "LEGAL_REHABILITATION",
  "PAROLE",
  "CLAIM",
  "BONUS",
  "ADJUSTMENT",
];

const zeroByType = (): Record<FinancialOperationType, Cents> =>
  Object.fromEntries(TYPES.map((type) => [type, 0])) as Record<FinancialOperationType, Cents>;

// Сводка за период.
export function buildEconomyReport(
  operations: ReportableOperation[],
  period: Period,
): EconomyReport {
  const inPeriod = operations.filter(
    (op) =>
      op.status === "POSTED" &&
      op.occurredAt.getTime() >= period.from.getTime() &&
      op.occurredAt.getTime() < period.to.getTime(),
  );

  const byType = Object.fromEntries(
    TYPES.map((type) => [type, { amount: 0, operations: 0 }]),
  ) as EconomyReport["byType"];

  const employees = new Map<string, EmployeeIncome>();

  let totalIncome = 0;
  let organizationIncome = 0;
  let employeeIncome = 0;
  let bonusPaid = 0;

  for (const op of inPeriod) {
    const bucket = byType[op.type];
    bucket.amount += op.amountTotal;
    bucket.operations += 1;

    const isBonus = op.type === "BONUS";
    if (!isBonus) {
      totalIncome += op.amountTotal;
      organizationIncome += op.amountOrganization;
      employeeIncome += op.amountEmployee;
    } else {
      bonusPaid += op.amountEmployee;
    }

    if (op.memberId) {
      const entry = employees.get(op.memberId) ?? {
        memberId: op.memberId,
        income: 0,
        bonus: 0,
        operations: 0,
        byType: zeroByType(),
      };
      if (isBonus) entry.bonus += op.amountEmployee;
      else entry.income += op.amountEmployee;
      entry.operations += 1;
      entry.byType[op.type] += op.amountEmployee;
      employees.set(op.memberId, entry);
    }
  }

  return {
    period,
    totalIncome,
    organizationIncome,
    employeeIncome,
    bonusPaid,
    byType,
    operations: inPeriod.length,
    averageOperation: inPeriod.length === 0 ? 0 : Math.round(totalIncome / inPeriod.length),
    employees: [...employees.values()].sort((a, b) => b.income - a.income),
  };
}
