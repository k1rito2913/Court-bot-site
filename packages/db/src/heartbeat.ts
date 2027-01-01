import { hostname } from "node:os";
import type { PrismaClient } from "./generated/client";

export const HEARTBEAT_INTERVAL_MS = 30_000;

type Db = Pick<PrismaClient, "$executeRaw" | "$queryRaw">;
type Details = Record<string, unknown>;
type Logger = { warn: (obj: object, msg: string) => void };

export type HeartbeatRow = {
  service: string;
  instance: string;
  startedAt: Date;
  lastSeenAt: Date;
  stoppedAt: Date | null;
  details: Details;
  ageSeconds: number;
};

export type ProcessLoad = {
  cpuPercent: number;
  rssMb: number;
  heapMb: number;
  loopLagMs: number;
};

const LAG_TICK_MS = 500;

export function createLoadMeter(): () => ProcessLoad {
  let cpu = process.cpuUsage();
  let at = process.hrtime.bigint();
  let lag = 0;
  let tick = Date.now();
  setInterval(() => {
    const now = Date.now();
    lag = Math.max(lag, now - tick - LAG_TICK_MS);
    tick = now;
  }, LAG_TICK_MS).unref();

  return () => {
    const used = process.cpuUsage(cpu);
    const now = process.hrtime.bigint();
    const elapsedMicros = Number(now - at) / 1_000;
    cpu = process.cpuUsage();
    at = now;
    const memory = process.memoryUsage();
    const load = {
      cpuPercent: elapsedMicros > 0 ? Math.round(((used.user + used.system) / elapsedMicros) * 1000) / 10 : 0,
      rssMb: Math.round(memory.rss / 1_048_576),
      heapMb: Math.round(memory.heapUsed / 1_048_576),
      loopLagMs: Math.max(0, Math.round(lag)),
    };
    lag = 0;
    return load;
  };
}

export function startHeartbeat(
  prisma: Db,
  service: string,
  collect: () => Details | Promise<Details> = () => ({}),
  options: { intervalMs?: number; logger?: Logger } = {},
): { stop: () => Promise<void> } {
  const instance = `${hostname()}:${process.pid}`;
  const startedAt = new Date(Date.now() - Math.round(process.uptime() * 1000));
  let warned = false;
  const load = createLoadMeter();

  const beat = async () => {
    try {
      const details = JSON.stringify({ ...(await collect()), ...load() });
      await prisma.$executeRaw`
        INSERT INTO "admin"."service_heartbeats" ("service", "instance", "started_at", "last_seen_at", "stopped_at", "details")
        VALUES (${service}, ${instance}, ${startedAt}, NOW(), NULL, ${details}::jsonb)
        ON CONFLICT ("service") DO UPDATE SET
          "instance" = EXCLUDED."instance",
          "started_at" = EXCLUDED."started_at",
          "last_seen_at" = NOW(),
          "stopped_at" = NULL,
          "details" = EXCLUDED."details"`;
      warned = false;
    } catch (err) {
      if (!warned) options.logger?.warn({ err: err instanceof Error ? err.message : String(err), service }, "Не удалось записать сигнал «я жив»");
      warned = true;
    }
  };

  void beat();
  const timer = setInterval(() => void beat(), options.intervalMs ?? HEARTBEAT_INTERVAL_MS);
  timer.unref();

  return {
    stop: async () => {
      clearInterval(timer);
      await prisma.$executeRaw`
        UPDATE "admin"."service_heartbeats" SET "stopped_at" = NOW()
         WHERE "service" = ${service} AND "instance" = ${instance}`.catch(() => undefined);
    },
  };
}

export async function readHeartbeats(prisma: Db): Promise<Map<string, HeartbeatRow>> {
  const rows = await prisma.$queryRaw<
    { service: string; instance: string; started_at: Date; last_seen_at: Date; stopped_at: Date | null; details: Details; age: number }[]
  >`
    SELECT "service", "instance", "started_at", "last_seen_at", "stopped_at", "details",
           EXTRACT(EPOCH FROM (NOW() - "last_seen_at"))::float8 AS "age"
      FROM "admin"."service_heartbeats"`;
  return new Map(
    rows.map((r) => [
      r.service,
      {
        service: r.service,
        instance: r.instance,
        startedAt: r.started_at,
        lastSeenAt: r.last_seen_at,
        stoppedAt: r.stopped_at,
        details: r.details ?? {},
        ageSeconds: Math.max(0, Math.round(Number(r.age))),
      },
    ]),
  );
}
