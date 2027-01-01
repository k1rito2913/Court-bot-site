import { hostname } from "node:os";
import { Client } from "pg";

// Healthcheck для Docker.
export type HealthVerdict = { healthy: boolean; reason: string };

export function judgeHeartbeat(
  row: { instance: string; age: number; stopped: boolean; details: Record<string, unknown> | null } | undefined,
  options: { service: string; maxAgeSeconds: number; host: string },
): HealthVerdict {
  if (!row) return { healthy: false, reason: `нет сигнала «${options.service}» в admin.service_heartbeats` };
  if (!row.instance.startsWith(`${options.host}:`)) return { healthy: false, reason: `сигнал от другого экземпляра (${row.instance})` };
  if (row.stopped) return { healthy: false, reason: "процесс отметил остановку" };
  if (row.age > options.maxAgeSeconds) return { healthy: false, reason: `сигнал устарел: ${Math.round(row.age)} с` };
  if (options.service === "bot" && row.details?.ready === false) return { healthy: false, reason: "бот не подключён к Discord" };
  return { healthy: true, reason: `сигнал ${Math.round(row.age)} с назад` };
}

async function main(): Promise<void> {
  const service = process.argv[2];
  const maxAgeSeconds = Number(process.argv[3]) > 0 ? Number(process.argv[3]) : 90;
  if (!service) throw new Error("Укажите сервис: healthcheck.js <bot|worker|api|site>");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL не задан");

  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5_000, statement_timeout: 5_000 });
  await client.connect();
  try {
    const { rows } = await client.query<{ instance: string; age: number; stopped: boolean; details: Record<string, unknown> | null }>(
      `SELECT "instance", EXTRACT(EPOCH FROM (NOW() - "last_seen_at"))::float8 AS "age", "stopped_at" IS NOT NULL AS "stopped", "details"
         FROM "admin"."service_heartbeats" WHERE "service" = $1`,
      [service],
    );
    const verdict = judgeHeartbeat(rows[0], { service, maxAgeSeconds, host: hostname() });
    console.log(`${service}: ${verdict.reason}`);
    process.exitCode = verdict.healthy ? 0 : 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
