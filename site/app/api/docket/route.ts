import { NextResponse } from "next/server";
import type { Prisma } from "@court/db/client";
import { getViewer } from "@/lib/access";
import { apiRoute } from "@/lib/api";
import { botCore, botPrisma } from "@/lib/bot/runtime";
import { ACTIVE_SERVER } from "@/lib/environments";
import { calendarPublicUrl, panelUrl } from "@/lib/env";
import { COURT_TIMEZONE } from "@/lib/timezone";

export const dynamic = "force-dynamic";

const select = {
  id: true,
  url: true,
  title: true,
  hearingAt: true,
  hearingPlace: true,
  parserConfig: { select: { instance: true, name: true } },
  status: { select: { name: true } },
  assignments: {
    where: { activeFlag: true, role: { in: ["JUDGE", "SECRETARY"] } },
    orderBy: [{ isPresiding: "desc" }, { assignedAt: "asc" }],
    select: {
      role: true,
      member: {
        select: {
          userId: true,
          displayName: true,
          user: { select: { globalName: true, username: true } },
          positionMembers: {
            where: { removedAt: null, position: { deletedAt: null, isActive: true } },
            orderBy: { position: { sortOrder: "asc" } },
            take: 1,
            select: { position: { select: { name: true } } },
          },
        },
      },
    },
  },
} satisfies Prisma.CaseSelect;

function forumLink(value: string) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
}

// В публичном расписании нет внутренних идентификаторов, прав и материалов дела.
export const GET = apiRoute(async () => {
  const db = botPrisma();
  const where = { server: ACTIVE_SERVER, archivedAt: null, listedAsCase: true };
  const cutoff = new Date(Date.now() - 2 * 3600_000);
  const [viewer, upcoming, past] = await Promise.all([
    getViewer(),
    db.case.findMany({ where: { ...where, hearingAt: { gte: cutoff } }, select, orderBy: { hearingAt: "asc" }, take: 100 }),
    db.case.findMany({ where: { ...where, hearingAt: { lt: cutoff } }, select, orderBy: { hearingAt: "desc" }, take: 20 }),
  ]);
  const userIds = new Set([...upcoming, ...past].flatMap((item) => item.assignments.map((a) => a.member.userId)));
  const profiles = await db.profile.findMany({
    where: { userId: { in: [...userIds] } },
    select: { userId: true, position: true, honorable: true },
  });
  const byUser = new Map(profiles.map((profile) => [profile.userId, profile]));
  const participant = ({ member, role }: (typeof upcoming)[number]["assignments"][number]) => {
    const profile = byUser.get(member.userId);
    const title = profile?.position.trim() || member.positionMembers[0]?.position.name.trim() ||
      (role === "JUDGE" ? "судья" : "секретарь");
    return {
      name: member.displayName || member.user.globalName || member.user.username,
      position: /^верховный\s+судья$/iu.test(title) ? "судья Верховного суда" : title,
      honorable: profile?.honorable ?? false,
    };
  };
  const internal = viewer?.inRoster && viewer.isJudge;
  const row = (item: (typeof upcoming)[number]) => ({
    href: internal ? `/cases/${item.id}` : forumLink(item.url),
    title: item.title,
    court: item.parserConfig?.instance?.trim() || item.parserConfig?.name.trim() || "Судебная инстанция",
    hearingAt: item.hearingAt,
    hearingPlaceLabel: botCore().hearingPlaceLabel(item.hearingPlace),
    status: item.status,
    judges: item.assignments.filter((a) => a.role === "JUDGE").map(participant),
    secretaries: item.assignments.filter((a) => a.role === "SECRETARY").map(participant),
  });
  return NextResponse.json({
    upcoming: upcoming.map(row),
    past: past.map(row),
    timezone: COURT_TIMEZONE,
    calendarUrl: calendarPublicUrl() || (panelUrl() ? "/calendar" : null),
  }, { headers: { "Cache-Control": "private, no-store" } });
});
