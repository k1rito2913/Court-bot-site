import { PrismaPg } from "@prisma/adapter-pg";
import type { Logger } from "@court/shared";
import { PrismaClient } from "./generated/client";
import { SEARCH_PATH } from "./search-path";

const LOG_CONFIG = [
  { emit: "event", level: "warn" },
  { emit: "event", level: "error" },
] as const;

let client: PrismaClient | null = null;

const positiveInt = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

// Клиент Prisma.
export function getPrisma(connectionString: string, logger?: Logger): PrismaClient {
  if (client) return client;

  const instance = new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      max: positiveInt(process.env.DATABASE_POOL_MAX, 10),
      idleTimeoutMillis: positiveInt(process.env.DATABASE_POOL_IDLE_MS, 30_000),
      connectionTimeoutMillis: positiveInt(process.env.DATABASE_POOL_CONNECT_MS, 10_000),
      options: `-c search_path=${SEARCH_PATH.replace(/ /g, "")}`,
    }),
    log: [...LOG_CONFIG],
  });

  if (logger) {
    instance.$on("warn", (event) => logger.warn({ prisma: event.message }));
    instance.$on("error", (event) => logger.error({ prisma: event.message }));
  }

  client = instance;
  return client;
}

export async function disconnectPrisma(): Promise<void> {
  if (!client) return;
  await client.$disconnect();
  client = null;
}

export { PrismaClient };
