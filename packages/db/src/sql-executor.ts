import type { PrismaClient } from "./generated/client";

// Исполнитель SQL.
export interface SqlExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

// Значения идут параметрами, это безопасно.
export const prismaExecutor = (prisma: PrismaClient): SqlExecutor => ({
  query: <T>(sql: string, params: unknown[] = []) =>
    prisma.$queryRawUnsafe<T[]>(sql, ...params) as Promise<T[]>,
});

// Центы из NUMERIC.
export function toCents(value: unknown): number {
  if (value === null || value === undefined) return 0;

  const text = String(value).trim();
  if (!text) return 0;

  const negative = text.startsWith("-");
  const [whole = "0", fraction = ""] = text.replace(/^[+-]/, "").split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2) || "0");

  return negative ? -cents : cents;
}

export function fromCents(cents: number): string {
  const rounded = Math.round(cents);
  const sign = rounded < 0 ? "-" : "";
  const absolute = Math.abs(rounded);

  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}
