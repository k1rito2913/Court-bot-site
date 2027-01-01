import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { guardApi, resolveCourtServers } from "@/lib/access";
import { apiRoute } from "@/lib/api";
import { avatarRef } from "@/lib/avatars";
import { botDiscordDirectory, botPrisma, type DirectoryMember } from "@/lib/bot/runtime";

export const dynamic = "force-dynamic";

// Кандидаты.
type Candidate = {
  discordUserId: string;
  username: string;
  globalName: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  userId: string | null;
  memberId: string | null;
  inStaff: boolean;
};

export const GET = apiRoute(async (req) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const limited = rateLimit(req, "lookup", "discord");
  if (limited) return limited;

  const db = botPrisma();
  const servers = await resolveCourtServers();
  const serverIds = servers.map((server) => server.id);
  const directory = botDiscordDirectory();
  const listMembers = directory?.listMembers?.bind(directory);

  const [guildMembers, known, active] = await Promise.all([
    listMembers
      ? Promise.all(servers.map((server) => listMembers(server.discordGuildId).catch(() => [] as DirectoryMember[]))).then((lists) => lists.flat())
      : Promise.resolve([] as DirectoryMember[]),
    db.user.findMany({
      where: { isLocalOnly: false },
      orderBy: { updatedAt: "desc" },
      select: { id: true, discordUserId: true, username: true, globalName: true, avatarUrl: true },
      take: 2000,
    }) as Promise<{ id: string; discordUserId: string; username: string; globalName: string | null; avatarUrl: string | null }[]>,
    db.serverMember.findMany({
      where: { serverId: { in: serverIds }, isActive: true },
      select: { id: true, serverId: true, userId: true, user: { select: { discordUserId: true } } },
    }) as Promise<{ id: string; serverId: string; userId: string; user: { discordUserId: string } }[]>,
  ]);

  active.sort((a, b) => serverIds.indexOf(b.serverId) - serverIds.indexOf(a.serverId));
  const staff = new Map(active.map((m) => [m.user.discordUserId, m]));
  const userIds = new Map(known.map((u) => [u.discordUserId, u.id]));
  const byId = new Map<string, Candidate>();
  for (const m of guildMembers) {
    if (m.isBot || byId.has(m.discordUserId)) continue;
    byId.set(m.discordUserId, { discordUserId: m.discordUserId, username: m.username, globalName: m.globalName, nickname: m.nickname, avatarUrl: m.avatarUrl, userId: null, memberId: null, inStaff: false });
  }
  for (const u of known) {
    if (!byId.has(u.discordUserId)) {
      byId.set(u.discordUserId, { discordUserId: u.discordUserId, username: u.username, globalName: u.globalName, nickname: null, avatarUrl: avatarRef(u), userId: u.id, memberId: null, inStaff: false });
    }
  }

  const items = [...byId.values()]
    .map((c) => {
      const member = staff.get(c.discordUserId);
      return { ...c, userId: member?.userId ?? userIds.get(c.discordUserId) ?? c.userId, memberId: member?.id ?? null, inStaff: Boolean(member) };
    })
    .sort((a, b) => Number(b.inStaff) - Number(a.inStaff) || (a.globalName ?? a.username).localeCompare(b.globalName ?? b.username, "ru"));

  return NextResponse.json({ items, directory: Boolean(directory?.listMembers) });
});
