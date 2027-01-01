import { botPrisma } from "@/lib/bot/runtime";

const DISCORD_ID = /^\d{17,20}$/;
const CDN = "https://cdn.discordapp.com/";

// Ссылка на аватар.
export function avatarRef(user: { discordUserId: string; avatarUrl?: string | null }): string | null {
  if (!DISCORD_ID.test(user.discordUserId)) return user.avatarUrl ?? null;
  return user.avatarUrl?.startsWith(CDN) ? user.avatarUrl : `/api/avatars/${user.discordUserId}`;
}

export const isAvatarId = (value: string) => DISCORD_ID.test(value);

const FRESH_MS = 6 * 60 * 60_000;
const RETRY_MS = 10 * 60_000;
const CACHE_MAX = 5_000;
type Entry = { url: string; at: number; ttl: number };
const cache = new Map<string, Entry>();

function remember(discordUserId: string, entry: Entry) {
  cache.delete(discordUserId);
  cache.set(discordUserId, entry);
  for (const key of cache.keys()) {
    if (cache.size <= CACHE_MAX) break;
    cache.delete(key);
  }
}
const pending = new Map<string, Promise<string>>();

function defaultAvatar(discordUserId: string) {
  const index = Number((BigInt(discordUserId) >> BigInt(22)) % BigInt(6));
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

async function alive(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(4_000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function fetchAvatar(discordUserId: string): Promise<string | null> {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) return null;
  try {
    const res = await fetch(`https://discord.com/api/v10/users/${discordUserId}`, {
      headers: { authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return null;
    const user = (await res.json()) as { id: string; avatar?: string | null };
    return user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : defaultAvatar(user.id);
  } catch {
    return null;
  }
}

async function resolve(discordUserId: string): Promise<string> {
  const db = botPrisma();
  const stored = (await db.user.findUnique({ where: { discordUserId }, select: { avatarUrl: true } })) as { avatarUrl: string | null } | null;
  if (!stored) {
    const url = defaultAvatar(discordUserId);
    remember(discordUserId, { url, at: Date.now(), ttl: RETRY_MS });
    return url;
  }
  if (stored.avatarUrl && (await alive(stored.avatarUrl))) {
    remember(discordUserId, { url: stored.avatarUrl, at: Date.now(), ttl: FRESH_MS });
    return stored.avatarUrl;
  }
  const fresh = await fetchAvatar(discordUserId);
  if (!fresh) {
    const url = stored.avatarUrl ?? defaultAvatar(discordUserId);
    remember(discordUserId, { url, at: Date.now(), ttl: RETRY_MS });
    return url;
  }
  if (stored.avatarUrl !== fresh) {
    await db.user.update({ where: { discordUserId }, data: { avatarUrl: fresh } }).catch(() => undefined);
  }
  remember(discordUserId, { url: fresh, at: Date.now(), ttl: FRESH_MS });
  return fresh;
}

export async function avatarFor(discordUserId: string): Promise<string> {
  const cached = cache.get(discordUserId);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.url;
  let job = pending.get(discordUserId);
  if (!job) {
    job = resolve(discordUserId).finally(() => pending.delete(discordUserId));
    pending.set(discordUserId, job);
  }
  return job;
}
