import { strict as assert } from "node:assert";
import { before, describe, it } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { ensureRuntimeSchema, pendingMigrations } from "../src/runtime-schema";

let db: PGlite;
let dir: string;

const executor = () => ({
  $queryRawUnsafe: async <T>(sql: string, ...params: unknown[]) => (await db.query(sql, params)).rows as T,
});

const silent = { debug() {}, info() {}, warn() {}, error() {}, child() { return silent; } } as never;

before(async () => {
  db = new PGlite();
  await db.exec(`CREATE TABLE "_prisma_migrations" (
    "id" TEXT PRIMARY KEY, "migration_name" TEXT NOT NULL,
    "finished_at" TIMESTAMPTZ, "rolled_back_at" TIMESTAMPTZ)`);
  dir = mkdtempSync(join(tmpdir(), "court-migrations-"));
  for (const name of ["20260101000000_a", "20260102000000_b", "20260103000000_c"]) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, "migration.sql"), "SELECT 1;");
  }
  writeFileSync(join(dir, "migration_lock.toml"), "provider = \"postgresql\"");
});

describe("Проверка схемы при запуске", () => {
  it("называет неприменённые миграции", async () => {
    await db.exec(`INSERT INTO "_prisma_migrations" VALUES ('1', '20260101000000_a', NOW(), NULL)`);
    await db.exec(`INSERT INTO "_prisma_migrations" VALUES ('2', '20260102000000_b', NOW(), NOW())`);
    assert.deepEqual(await pendingMigrations(executor(), dir), ["20260102000000_b", "20260103000000_c"]);
  });

  it("всё применено — пусто", async () => {
    await db.exec(`INSERT INTO "_prisma_migrations" VALUES ('3', '20260102000000_b', NOW(), NULL), ('4', '20260103000000_c', NOW(), NULL)`);
    assert.deepEqual(await pendingMigrations(executor(), dir), []);
  });

  it("ничего не меняет в базе и не падает без таблицы истории", async () => {
    const empty = new PGlite();
    const ok = await ensureRuntimeSchema(
      { $queryRawUnsafe: async <T>(sql: string) => (await empty.query(sql)).rows as T },
      silent,
    );
    assert.equal(ok, false);
    const tables = await empty.query(`SELECT 1 FROM information_schema.tables WHERE table_schema = 'public'`);
    assert.equal(tables.rows.length, 0, "проверка не создаёт таблиц");
  });

  it("каталог проекта: все миграции на месте и по порядку", async () => {
    const all = await pendingMigrations(
      { $queryRawUnsafe: async <T>() => [] as T },
      join(import.meta.dirname, "../prisma/migrations"),
    );
    assert.ok(all && all.length > 0);
    assert.deepEqual(all, [...all].sort());
  });
});
