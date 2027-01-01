import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { isDiscordId } from "@court/core";
import type { AppContext } from "./context";
import { defaultAvatarUrl } from "@court/notifications";
import type { Guards } from "./middleware/rbac";

const CDN = "https://cdn.discordapp.com/";

// Ссылка на аватар.
export function avatarRef(user: { discordUserId: string; username?: string; isLocalOnly?: boolean | null; avatarUrl?: string | null }): string | null {
  if (user.isLocalOnly || !isDiscordId(user.discordUserId)) return user.avatarUrl ?? null;
  const nameless = user.username === user.discordUserId;
  return !nameless && user.avatarUrl?.startsWith(CDN) ? user.avatarUrl : `/api/avatars/${user.discordUserId}`;
}

const FRESH_MS = 6 * 60 * 60_000;
const RETRY_MS = 10 * 60_000;
const PARALLEL = 2;
const CACHE_MAX = 5_000;

type Entry = { url: string; at: number; ttl: number };

async function alive(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(4_000) });
    return res.ok;
  } catch {
    return false;
  }
}

type Profile = { avatarUrl: string; username: string; globalName: string | null };

async function fetchProfile(token: string, discordUserId: string): Promise<Profile | null> {
  try {
    const res = await fetch(`https://discord.com/api/v10/users/${discordUserId}`, {
      headers: { authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return null;
    const user = (await res.json()) as { id: string; username: string; global_name?: string | null; avatar?: string | null };
    return {
      avatarUrl: user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : defaultAvatarUrl(user.id),
      username: user.username,
      globalName: user.global_name ?? null,
    };
  } catch {
    return null;
  }
}

export function registerAvatarRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const cache = new Map<string, Entry>();
  const pending = new Map<string, Promise<string>>();
  const queue: (() => void)[] = [];
  let running = 0;

  const slot = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= PARALLEL) await new Promise<void>((resolve) => queue.push(resolve));
    running += 1;
    try {
      return await work();
    } finally {
      running -= 1;
      queue.shift()?.();
    }
  };

  const remember = (discordUserId: string, entry: Entry): void => {
    cache.delete(discordUserId);
    cache.set(discordUserId, entry);
    for (const key of cache.keys()) {
      if (cache.size <= CACHE_MAX) break;
      cache.delete(key);
    }
  };

  const resolve = async (discordUserId: string): Promise<string> => {
    const stored = await ctx.prisma.user.findUnique({ where: { discordUserId }, select: { avatarUrl: true, username: true } });
    if (!stored) {
      const url = defaultAvatarUrl(discordUserId);
      remember(discordUserId, { url, at: Date.now(), ttl: RETRY_MS });
      return url;
    }
    const nameless = stored.username === discordUserId;

    if (!nameless && stored.avatarUrl && (await alive(stored.avatarUrl))) {
      remember(discordUserId, { url: stored.avatarUrl, at: Date.now(), ttl: FRESH_MS });
      return stored.avatarUrl;
    }

    const profile = await slot(() => fetchProfile(ctx.env.DISCORD_BOT_TOKEN, discordUserId));
    const fresh = profile?.avatarUrl ?? null;
    if (!profile || !fresh) {
      const url = stored.avatarUrl ?? defaultAvatarUrl(discordUserId);
      remember(discordUserId, { url, at: Date.now(), ttl: RETRY_MS });
      return url;
    }

    if (stored.avatarUrl !== fresh || nameless) {
      await ctx.prisma.user
        .update({
          where: { discordUserId },
          data: { avatarUrl: fresh, ...(nameless ? { username: profile.username, globalName: profile.globalName } : {}) },
        })
        .catch((err: unknown) => ctx.logger.warn({ discordUserId, err: String(err) }, "Не удалось сохранить аватар"));
    }
    remember(discordUserId, { url: fresh, at: Date.now(), ttl: FRESH_MS });
    return fresh;
  };

  app.get("/api/avatars/:discordUserId", { preHandler: guards.requireAuth }, async (request, reply) => {
    const { discordUserId } = z.object({ discordUserId: z.string().refine(isDiscordId, "Некорректный Discord ID") }).parse(request.params);
    if (discordUserId !== request.currentUser!.discordUserId) await guards.requireCourtMember(request, reply);

    const cached = cache.get(discordUserId);
    let url: string;
    if (cached && Date.now() - cached.at < cached.ttl) {
      url = cached.url;
    } else {
      let job = pending.get(discordUserId);
      if (!job) {
        job = resolve(discordUserId).finally(() => pending.delete(discordUserId));
        pending.set(discordUserId, job);
      }
      url = await job;
    }

    return reply.header("Cache-Control", "private, max-age=3600").redirect(url, 302);
  });
}
