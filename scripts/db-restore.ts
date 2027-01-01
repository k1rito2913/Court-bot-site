import { config as loadDotenv } from "dotenv";
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { pgConnection, type PgConnection } from "./pg-connection";

loadDotenv({ quiet: true });

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  const input = process.argv[2] && resolve(process.argv[2]);

  if (!databaseUrl) throw new Error("DATABASE_URL не задан ни в окружении, ни в .env");
  if (!input) throw new Error("Использование: npm run db:restore -- ./backup.dump --confirm");
  if (!process.argv.includes("--confirm")) {
    throw new Error("Восстановление удаляет текущие данные. Повторите с --confirm.");
  }

  const info = await stat(input).catch(() => null);
  if (!info?.isFile() || info.size === 0) {
    throw new Error(`Файл копии отсутствует или пуст: ${input}`);
  }

  const connection = pgConnection(databaseUrl);
  await pgRestore(["--list", input], ["ignore", "ignore", "inherit"], "Копия не читается");

  await pgRestore(
    [
      "--clean",
      "--if-exists",
      "--no-owner",
      "--no-privileges",
      "--exit-on-error",
      ...connection.args,
      "--dbname",
      connection.dbname,
      input,
    ],
    "inherit",
    "Восстановление не завершилось",
    connection,
  );

  console.log(`База восстановлена из: ${input}`);
}

function pgRestore(
  args: string[],
  stdio: "inherit" | ("ignore" | "inherit")[],
  failure: string,
  connection?: PgConnection,
): Promise<void> {
  return new Promise((ok, fail) => {
    const child = spawn("pg_restore", args, { stdio, ...(connection ? { env: connection.env } : {}) });

    child.on("error", (error) => {
      fail(new Error(`Не удалось запустить pg_restore: ${error.message}`));
    });

    child.on("exit", (code) => {
      if (code === 0) return ok();
      fail(new Error(`${failure} (код ${code})`));
    });
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
