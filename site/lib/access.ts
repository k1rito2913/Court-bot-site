import { cache } from "react";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { isNextControlFlow, logApiFailure } from "@/lib/api";
import { botCore, botPrisma } from "@/lib/bot/runtime";
import type { AccessRole } from "@court/core";
import { developerDiscordIds } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { readSession } from "@/lib/session";
import { COURT_TIMEZONE } from "@/lib/timezone";
import { bestSiteAccess, parseCourtGuildIds, type AccessFlags } from "@/lib/access-rules";

export type Viewer = AccessFlags & {
  canUsePanel: boolean;
  userId: string;
  discordUserId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  serverId: string;
  serverTimezone: string;
  courtServerIds: string[];
  inRoster: boolean;
  memberId: string | null;
  positions: string[];
  profile: {
    position: string;
    documentStyle: string;
    signatureImage: string | null;
    honorable: boolean;
    honorableSeal: string | null;
    signerName: string | null;
    signerPosition: string | null;
    lastSeenAt: Date | null;
  };
};

type ServerRow = { id: string; discordGuildId: string; timezone: string };

const serverCache: { value?: ServerRow[]; at: number } = { at: 0 };

// Серверы суда.
export async function resolveCourtServers(): Promise<ServerRow[]> {
  if (serverCache.value && Date.now() - serverCache.at < 30_000) return serverCache.value;
  const raw = process.env.COURT_GUILD_ID || process.env.DISCORD_GUILD_ID || "";
  const guildIds = parseCourtGuildIds(raw);
  const select = { id: true, discordGuildId: true, timezone: true };
  let servers: ServerRow[];
  if (guildIds.length) {
    const rows: ServerRow[] = await botPrisma().server.findMany({ where: { discordGuildId: { in: guildIds }, deletedAt: null }, select });
    servers = guildIds.flatMap((id) => rows.filter((row) => row.discordGuildId === id));
    if (!servers.length) throw new Error(`Ни один сервер из COURT_GUILD_ID=${raw} не найден в БД бота.`);
    const missing = guildIds.filter((id) => !servers.some((row) => row.discordGuildId === id));
    if (missing.length) console.warn(`[site] COURT_GUILD_ID: серверов ${missing.join(", ")} нет в БД бота — они пропущены`);
  } else if (raw.trim()) {
    throw new Error(`COURT_GUILD_ID=${raw}: ожидаются Discord ID через запятую.`);
  } else {
    servers = await botPrisma().server.findMany({ where: { deletedAt: null, isActive: true }, select, orderBy: { name: "asc" } });
    if (!servers.length) throw new Error("В БД бота нет активного Discord-сервера.");
  }
  serverCache.value = servers;
  serverCache.at = Date.now();
  return servers;
}

export async function resolveCourtServer(): Promise<ServerRow> {
  return (await resolveCourtServers())[0]!;
}

// Права из базы.
export const loadViewer = cache(async (userId: string, discordUserId: string): Promise<Viewer | null> => {
  const db = botPrisma();
  const servers = await resolveCourtServers();
  const serverIds = servers.map((server) => server.id);
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, discordUserId: true, username: true, globalName: true, avatarUrl: true },
  });
  if (!user || user.discordUserId !== discordUserId) return null;

  type Member = { id: string; serverId: string; displayName: string | null; positionMembers: { position: { name: string } }[] };
  const [permissions, members, profile] = await Promise.all([
    db.permission.findMany({ where: { serverId: { in: serverIds }, userId }, select: { serverId: true, role: true, scopes: true } }) as Promise<
      { serverId: string; role: string; scopes: unknown }[]
    >,
    db.serverMember.findMany({
      where: { serverId: { in: serverIds }, userId, isActive: true },
      select: {
        id: true,
        serverId: true,
        displayName: true,
        positionMembers: {
          where: { removedAt: null, position: { deletedAt: null } },
          orderBy: { assignedAt: "asc" },
          select: { position: { select: { name: true } } },
        },
      },
    }) as Promise<Member[]>,
    prisma.profile.findUnique({ where: { userId } }),
  ]);

  const isDeveloper = developerDiscordIds().has(user.discordUserId);
  const memberOf = (serverId: string) => members.find((m) => m.serverId === serverId) ?? null;
  const { flags, index } = bestSiteAccess(
    servers.map((server) => {
      const member = memberOf(server.id);
      return {
        isDeveloper,
        permissionRole: permissions.find((p) => p.serverId === server.id)?.role ?? null,
        permissionScopes: permissions.find((p) => p.serverId === server.id)?.scopes ?? [],
        inRoster: Boolean(member),
        positions: (member?.positionMembers ?? []).map((pm) => pm.position.name),
      };
    }),
  );
  const server = servers[index] ?? servers[0]!;
  const member = memberOf(server.id) ?? members[0] ?? null;
  const positions: string[] = [
    ...new Set([member, ...members].flatMap((m) => (m?.positionMembers ?? []).map((pm) => pm.position.name))),
  ];

  const viewer: Viewer = {
    ...flags,
    canUsePanel: flags.botRole ? botCore().canUsePanel(flags.botRole as AccessRole) : false,
    userId: user.id,
    discordUserId: user.discordUserId,
    username: user.username,
    displayName: member?.displayName || user.globalName || user.username,
    avatarUrl: user.avatarUrl ?? null,
    serverId: server.id,
    serverTimezone: COURT_TIMEZONE,
    inRoster: members.length > 0,
    memberId: member?.id ?? null,
    courtServerIds: serverIds,
    positions,
    profile: {
      position: profile?.position || positions[0] || "",
      documentStyle: profile?.documentStyle || "SUPREME",
      signatureImage: profile?.signatureImage ?? null,
      honorable: Boolean(profile?.honorable),
      honorableSeal: profile?.honorableSeal ?? null,
      signerName: profile?.signerName ?? null,
      signerPosition: profile?.signerPosition ?? null,
      lastSeenAt: profile?.lastSeenAt ?? null,
    },
  };
  return viewer;
});

// Текущий пользователь.
export async function getViewer(): Promise<Viewer | null> {
  const session = await readSession();
  if (!session) return null;
  return loadViewer(session.userId, session.discordUserId);
}

export type GuardKind = "user" | "judge" | "cases" | "staff" | "settings" | "templates";

function allowed(viewer: Viewer, kind: GuardKind) {
  if (kind === "judge") return viewer.isJudge;
  if (kind === "cases") return viewer.canManageCases;
  if (kind === "staff") return viewer.canManageStaff;
  if (kind === "settings") return viewer.canManageSettings;
  if (kind === "templates") return viewer.canManageTemplates;
  return true;
}

const DENIED: Record<GuardKind, string> = {
  user: "Не авторизован",
  judge: "Раздел доступен только составу суда",
  cases: "Действие доступно лидеру и заместителю с правом «Рабочее пространство»",
  staff: "Состав меняют лидер и заместитель с правом «Рабочее пространство»",
  settings: "Реквизиты суда меняют лидер и заместитель с правом «Рабочее пространство»",
  templates: "Шаблоны актов меняют лидер и заместитель с правом «Документооборот»",
};

// Проверка прав в API.
export async function guardApi(kind: GuardKind = "judge"): Promise<{ viewer: Viewer; response?: undefined } | { viewer?: undefined; response: NextResponse }> {
  let viewer: Viewer | null;
  try {
    viewer = await getViewer();
  } catch (error) {
    if (isNextControlFlow(error)) throw error;
    const requestId = logApiFailure(error, { op: "guardApi", kind });
    return {
      response: NextResponse.json({ error: "Сервис временно недоступен: не удалось проверить права. Сообщите администратору код обращения.", requestId }, { status: 503 }),
    };
  }
  if (!viewer) return { response: NextResponse.json({ error: "Не авторизован" }, { status: 401 }) };
  if (!allowed(viewer, kind)) {
    return { response: NextResponse.json({ error: DENIED[kind] }, { status: 403 }) };
  }
  return { viewer };
}

// Проверка прав страницы.
export async function requirePage(kind: GuardKind = "judge"): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/api/auth/session-expired");
  if (!allowed(viewer, kind)) redirect("/no-access");
  return viewer;
}
