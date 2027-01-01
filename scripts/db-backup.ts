import { config as loadDotenv } from "dotenv";
import { spawn } from "node:child_process";
import { mkdir, stat, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pgConnection } from "./pg-connection";

loadDotenv({ quiet: true });

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL не задан ни в окружении, ни в .env");

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const output = resolve(process.argv[2] ?? `backups/court-bot-${stamp}.dump`);

  await mkdir(dirname(output), { recursive: true });

  const existing = await stat(output).catch(() => null);
  if (existing && existing.size > 0) {
    throw new Error(`Файл уже существует, перезапись отменена: ${output}`);
  }

  await dump(output, databaseUrl);

  console.log(`Резервная копия создана: ${output}`);
}

function dump(output: string, databaseUrl: string): Promise<void> {
  const connection = pgConnection(databaseUrl);
  return new Promise((ok, fail) => {
    const child = spawn(
      "pg_dump",
      ["--format=custom", "--no-owner", "--no-privileges", "--file", output, ...connection.args, "--dbname", connection.dbname],
      { stdio: "inherit", env: connection.env },
    );

    child.on("error", (error) => {
      fail(new Error(`Не удалось запустить pg_dump: ${error.message}`));
    });

    child.on("exit", (code) => {
      if (code === 0) return ok();

      unlink(output)
        .catch(() => undefined)
        .finally(() => {
          fail(new Error(`pg_dump завершился с кодом ${code}; неполный файл удалён`));
        });
    });
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
