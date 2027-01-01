import type { Prisma } from "./generated/client";

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export const toJson = (value: JsonValue | object): Prisma.InputJsonValue =>
  value as Prisma.InputJsonValue;
