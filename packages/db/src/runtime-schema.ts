import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Logger } from "@court/shared";

interface Executor {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
}

function migrationsDir(): string | null {
  const candidates = [join(__dirname, "..", "prisma", "migrations"), join(__dirname, "..", "..", "prisma", "migrations")];
  return candidates.find((dir) => existsSync(dir)) ?? null;
}

export async function pendingMigrations(prisma: Executor, dir: string | null = migrationsDir()): Promise<string[] | null> {
  if (!dir) return null;
  const expected = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "migration.sql")))
    .map((entry) => entry.name)
    .sort();
  const applied = await prisma.$queryRawUnsafe<{ migration_name: string }[]>(
    `SELECT "migration_name" FROM "public"."_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`,
  );
  const done = new Set(applied.map((row) => row.migration_name));
  return expected.filter((name) => !done.has(name));
}

export async function ensureRuntimeSchema(prisma: Executor, logger: Logger): Promise<boolean> {
  try {
    const pending = await pendingMigrations(prisma);
    if (pending === null) {
      logger.warn("Каталог миграций не найден рядом с @court/db — проверка схемы пропущена");
      return true;
    }
    if (pending.length === 0) return true;
    logger.error(
      { pending },
      `База данных не обновлена: не применено миграций — ${pending.length}. Выполните npm run db:migrate и перезапустите процесс`,
    );
    return false;
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : String(err) },
      "Не удалось проверить схему базы: выполните npm run db:migrate и перезапустите процесс",
    );
    return false;
  }
}
