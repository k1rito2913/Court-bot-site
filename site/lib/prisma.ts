import type { PrismaClient } from "@court/db/client";
import { botPrisma } from "@/lib/bot/runtime";

// Prisma-клиент.
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = botPrisma() as unknown as Record<string | symbol, unknown>;
    const value = client[prop];
    return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(client) : value;
  },
});
