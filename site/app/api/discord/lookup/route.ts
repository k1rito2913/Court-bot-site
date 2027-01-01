import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { z } from "zod";
import { guardApi, resolveCourtServers } from "@/lib/access";
import { apiRoute, parseQuery } from "@/lib/api";
import { avatarRef } from "@/lib/avatars";
import { botDiscordDirectory, botPrisma, type DirectoryMember } from "@/lib/bot/runtime";
import { isDiscordId } from "@court/shared/rules";

export const dynamic = "force-dynamic";

// Поиск пользователя Discord.
const lookupQuery = z.object({ q: z.string().max(100).optional() });

type Found = DirectoryMember & { userId: string | null; inStaff: boolean; memberId: string | null };

export const GET = apiRoute(async (req) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const limited = rateLimit(req, "lookup", "discord");
  if (limited) return limited;
  const { q } = parseQuery(req, lookupQuery);
  const query = (q ?? "").trim();
  if (query.length < 2) return NextResponse.json({ items: [], directory: Boolean(botDiscordDirectory()) });

  const db = botPrisma();
  const servers = await resolveCourtServers();
  const directory = botDiscordDirectory();
  const byId = isDiscordId(query);

  let found: DirectoryMember[] = [];
  if (directory) {
    found = byId
      ? [await directory.fetchUser(query)].filter((u): u is DirectoryMember => u !== null)
      : (await Promise.all(servers.map((server) => directory.searchByUsername(server.discordGuildId, query)))).flat();
  }

  for (const user of found) {
    if (user.isBot) continue;
    const fromDiscord = { username: user.username, globalName: user.globalName, ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}) };
    await db.user
      .upsert({ where: { discordUserId: user.discordUserId }, update: fromDiscord, create: { discordUserId: user.discordUserId, ...fromDiscord } })
      .catch(() => undefined);
  }
  if (byId && found.length === 0) {
    await db.user
      .upsert({ where: { discordUserId: query }, update: {}, create: { discordUserId: query, username: query } })
      .catch(() => undefined);
  }

  const known = await db.user.findMany({
    where: byId
      ? { discordUserId: query }
      : { OR: [{ username: { contains: query, mode: "insensitive" } }, { globalName: { contains: query, mode: "insensitive" } }] },
    select: { id: true, discordUserId: true, username: true, globalName: true, avatarUrl: true },
    take: 10,
  });

  const merged = new Map<string, Found>();
  for (const user of found) {
    if (user.isBot || merged.has(user.discordUserId)) continue;
    merged.set(user.discordUserId, { ...user, userId: null, inStaff: false, memberId: null });
  }
  for (const user of known as { id: string; discordUserId: string; username: string; globalName: string | null; avatarUrl: string | null }[]) {
    const existing = merged.get(user.discordUserId);
    merged.set(user.discordUserId, {
      discordUserId: user.discordUserId,
      username: existing?.username || user.username,
      nickname: existing?.nickname ?? null,
      globalName: existing?.globalName ?? user.globalName,
      avatarUrl: existing?.avatarUrl ?? avatarRef(user),
      isBot: false,
      userId: user.id,
      inStaff: false,
      memberId: null,
    });
  }

  const ids = [...merged.keys()];
  if (ids.length) {
    const serverIds = servers.map((server) => server.id);
    const members = (await db.serverMember.findMany({
      where: { serverId: { in: serverIds }, isActive: true, user: { discordUserId: { in: ids } } },
      select: { id: true, serverId: true, userId: true, user: { select: { discordUserId: true } } },
    })) as { id: string; serverId: string; userId: string; user: { discordUserId: string } }[];
    members.sort((a, b) => serverIds.indexOf(b.serverId) - serverIds.indexOf(a.serverId));
    for (const member of members) {
      const row = merged.get(member.user.discordUserId);
      if (row) merged.set(member.user.discordUserId, { ...row, inStaff: true, memberId: member.id, userId: member.userId });
    }
  }

  return NextResponse.json({ items: [...merged.values()].slice(0, 10), directory: Boolean(directory) });
});
