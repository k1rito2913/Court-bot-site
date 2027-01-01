import { botPrisma } from "@/lib/bot/runtime";
import { COURT_TIMEZONE } from "@/lib/timezone";

export const ACTIVE_SERVER = { deletedAt: null, isActive: true } as const;

const LABEL_KEY = "environmentLabel";

export function environmentLabelOf(settings: unknown): string | null {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return null;
  const value = (settings as Record<string, unknown>)[LABEL_KEY];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export type Environment = { id: string; label: string; timezone: string; active: boolean };

const cache: { at: number; value?: Environment[] } = { at: 0 };

// Окружения.
export async function listEnvironments(): Promise<Environment[]> {
  if (cache.value && Date.now() - cache.at < 30_000) return cache.value;
  const rows: { id: string; name: string; settings: unknown; timezone: string | null; isActive: boolean }[] = await botPrisma().server.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, settings: true, timezone: true, isActive: true },
  });
  const value = rows.map((row, index) => ({
    id: row.id,
    label: environmentLabelOf(row.settings) ?? (rows.length > 1 ? `Окружение ${index + 1}` : "Основное окружение"),
    timezone: COURT_TIMEZONE,
    active: row.isActive,
  }));
  cache.value = value;
  cache.at = Date.now();
  return value;
}

export async function environmentTag(): Promise<(serverId: string) => { id: string; label: string } | null> {
  const all = await listEnvironments();
  const active = all.filter((env) => env.active);
  if (active.length < 2) return () => null;
  const byId = new Map(all.map((env) => [env.id, env]));
  return (serverId) => {
    const env = byId.get(serverId);
    return env ? { id: env.id, label: env.label } : null;
  };
}
