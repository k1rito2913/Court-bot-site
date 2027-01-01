import { prisma } from "@/lib/prisma";
import { renderStats } from "@/lib/render/browser";

const INTERVAL_MS = 30_000;
const WINDOW_MS = 15 * 60_000;

type SiteError = { at: number; message: string; path: string };
type State = { started: boolean; errors: SiteError[]; last: SiteError | null };

const state: State = ((globalThis as Record<string, unknown>).__courtSiteHealth ??= { started: false, errors: [], last: null }) as State;

const LAG_TICK_MS = 500;
const meter = { cpu: process.cpuUsage(), at: Date.now(), lag: 0, tick: Date.now() };

function processLoad() {
  const used = process.cpuUsage(meter.cpu);
  const now = Date.now();
  const elapsedMicros = (now - meter.at) * 1_000;
  meter.cpu = process.cpuUsage();
  meter.at = now;
  const memory = process.memoryUsage();
  const load = {
    cpuPercent: elapsedMicros > 0 ? Math.round(((used.user + used.system) / elapsedMicros) * 1000) / 10 : 0,
    rssMb: Math.round(memory.rss / 1_048_576),
    heapMb: Math.round(memory.heapUsed / 1_048_576),
    loopLagMs: Math.max(0, Math.round(meter.lag)),
  };
  meter.lag = 0;
  return load;
}

const recent = () => {
  const since = Date.now() - WINDOW_MS;
  state.errors = state.errors.filter((e) => e.at >= since);
  return state.errors;
};

async function beat(instance: string, startedAt: Date) {
  const errors = recent();
  const details = JSON.stringify({
    errors15m: errors.length,
    lastError: state.last ? { message: state.last.message, path: state.last.path, at: new Date(state.last.at).toISOString() } : null,
    ...processLoad(),
    render: renderStats(),
  });
  await prisma.$executeRaw`
    INSERT INTO "admin"."service_heartbeats" ("service", "instance", "started_at", "last_seen_at", "stopped_at", "details")
    VALUES ('site', ${instance}, ${startedAt}, NOW(), NULL, ${details}::jsonb)
    ON CONFLICT ("service") DO UPDATE SET
      "instance" = EXCLUDED."instance",
      "started_at" = EXCLUDED."started_at",
      "last_seen_at" = NOW(),
      "stopped_at" = NULL,
      "details" = EXCLUDED."details"`;
}

export function startSiteHeartbeat() {
  if (state.started) return;
  state.started = true;
  const instance = `${process.env.HOSTNAME || process.env.COMPUTERNAME || "site"}:${process.pid}`;
  const startedAt = new Date(Date.now() - Math.round(process.uptime() * 1000));
  let warned = false;
  const run = () =>
    beat(instance, startedAt)
      .then(() => {
        warned = false;
      })
      .catch((error: unknown) => {
        if (!warned) console.error("[site] Не удалось записать сигнал «я жив»:", error instanceof Error ? error.message : error);
        warned = true;
      });
  void run();
  setInterval(() => void run(), INTERVAL_MS).unref();
  setInterval(() => {
    const now = Date.now();
    meter.lag = Math.max(meter.lag, now - meter.tick - LAG_TICK_MS);
    meter.tick = now;
  }, LAG_TICK_MS).unref();

  const stop = () => {
    void prisma.$executeRaw`UPDATE "admin"."service_heartbeats" SET "stopped_at" = NOW() WHERE "service" = 'site' AND "instance" = ${instance}`.catch(() => undefined);
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

export function recordSiteError(error: unknown, path: string, method: string) {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
  const entry = { at: Date.now(), message, path };
  state.errors.push(entry);
  state.last = entry;
  recent();
  const context = JSON.stringify({ path, method, digest: (error as { digest?: unknown })?.digest ?? null });
  void prisma.$executeRaw`
    INSERT INTO "admin"."system_logs" ("id", "level", "source", "message", "context", "created_at")
    VALUES (gen_random_uuid(), 'error', 'site', ${`Ошибка на сайте: ${message}`}, ${context}::jsonb, ${new Date().toISOString()}::timestamp)`.catch(() => undefined);
}
