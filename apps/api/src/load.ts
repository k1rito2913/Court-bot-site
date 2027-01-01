import { statfs } from "node:fs/promises";
import { cpus, freemem, hostname, loadavg, platform, totalmem, uptime } from "node:os";
import type { FastifyInstance } from "fastify";
import { HEARTBEAT_INTERVAL_MS, readHeartbeats, type HeartbeatRow } from "@court/db";
import type { AppContext } from "./context";
import type { Guards } from "./middleware/rbac";

// Нагрузка на сервер.
const SAMPLE_MS = 10_000;
const HISTORY = 90;
const STALE_SECONDS = Math.round((HEARTBEAT_INTERVAL_MS * 3) / 1000);
const SERVICES = ["api", "site", "bot", "worker"] as const;

type Sample = { at: string; cpu: number; mem: number };
type CpuTimes = { idle: number; total: number };

const history: Sample[] = [];
let previous: CpuTimes | null = null;
let timer: NodeJS.Timeout | null = null;

function cpuTimes(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const cpu of cpus()) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
  }
  return { idle, total };
}

const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

function sample() {
  const now = cpuTimes();
  if (previous) {
    const total = now.total - previous.total;
    history.push({
      at: new Date().toISOString(),
      cpu: percent(total - (now.idle - previous.idle), total),
      mem: percent(totalmem() - freemem(), totalmem()),
    });
    if (history.length > HISTORY) history.shift();
  }
  previous = now;
}

function startSampler() {
  if (timer) return;
  sample();
  timer = setInterval(sample, SAMPLE_MS);
  timer.unref();
}

const mb = (bytes: number) => Math.round(bytes / 1_048_576);
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

function processRow(service: string, hb: HeartbeatRow | undefined) {
  if (!hb) return { service, state: "unknown" as const, instance: null, startedAt: null, lastSeenAt: null, cpuPercent: null, rssMb: null, heapMb: null, loopLagMs: null };
  const alive = !hb.stoppedAt && hb.ageSeconds <= STALE_SECONDS;
  return {
    service,
    state: alive ? ("running" as const) : ("stopped" as const),
    instance: hb.instance,
    startedAt: hb.startedAt.toISOString(),
    lastSeenAt: hb.lastSeenAt.toISOString(),
    cpuPercent: alive ? number(hb.details.cpuPercent) : null,
    rssMb: alive ? number(hb.details.rssMb) : null,
    heapMb: alive ? number(hb.details.heapMb) : null,
    loopLagMs: alive ? number(hb.details.loopLagMs) : null,
  };
}

export function registerLoadRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  startSampler();

  app.get("/api/system/load", { preHandler: guards.requireDeveloper }, async () => {
    const [heartbeats, disk, database, feed] = await Promise.all([
      readHeartbeats(ctx.prisma).catch(() => new Map<string, HeartbeatRow>()),
      statfs(process.cwd())
        .then((fs) => ({ totalMb: mb(fs.blocks * fs.bsize), freeMb: mb(fs.bavail * fs.bsize) }))
        .catch(() => null),
      ctx.prisma.$queryRaw<{ size: bigint; connections: bigint; images: bigint }[]>`
        SELECT pg_database_size(current_database()) AS "size",
               (SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database()) AS "connections",
               COALESCE(pg_total_relation_size(to_regclass('"site"."RenderedImage"')), 0)
                 + COALESCE(pg_total_relation_size(to_regclass('"site"."UploadedImage"')), 0) AS "images"`
        .then((rows) => (rows[0] ? { sizeMb: mb(Number(rows[0].size)), imagesMb: mb(Number(rows[0].images)), connections: Number(rows[0].connections) } : null))
        .catch(() => null),
      ctx.prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "site"."RenderFeed" WHERE "status" IN ('PENDING', 'SENDING')`
        .then((rows) => Number(rows[0]?.n ?? 0))
        .catch(() => null),
    ]);

    const site = heartbeats.get("site");
    const siteAlive = Boolean(site && !site.stoppedAt && site.ageSeconds <= STALE_SECONDS);
    const render = siteAlive && site?.details.render && typeof site.details.render === "object" ? (site.details.render as Record<string, unknown>) : null;
    const total = totalmem();
    const last = history[history.length - 1];

    return {
      checkedAt: new Date().toISOString(),
      sampleSeconds: SAMPLE_MS / 1000,
      host: {
        hostname: hostname(),
        platform: platform(),
        cores: cpus().length,
        cpuPercent: last?.cpu ?? null,
        loadAverage: platform() === "win32" ? null : loadavg().map((value) => Math.round(value * 100) / 100),
        memoryTotalMb: mb(total),
        memoryUsedMb: mb(total - freemem()),
        disk,
        uptimeSeconds: Math.round(uptime()),
      },
      history,
      processes: SERVICES.map((service) => processRow(service, heartbeats.get(service))),
      render: render
        ? {
            renders15m: number(render.renders15m) ?? 0,
            failed15m: number(render.failed15m) ?? 0,
            avgMs: number(render.avgMs),
            maxMs: number(render.maxMs),
            running: number(render.running) ?? 0,
            waiting: number(render.waiting) ?? 0,
            concurrency: number(render.concurrency),
            lastAt: typeof render.lastAt === "string" ? render.lastAt : null,
          }
        : null,
      feedPending: feed,
      database,
    };
  });
}
