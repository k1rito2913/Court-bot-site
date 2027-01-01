import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { listRoster } from "@/lib/cases";
import { prisma } from "@/lib/prisma";
import { apiRoute } from "@/lib/api";
import { botAudit } from "@/lib/audit";

type RosterRow = { userId: string; sort: number; name: string; positions: string[]; avatarUrl: string | null; memberId: string };

// Состав суда.
async function handleGET() {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const roster: RosterRow[] = await listRoster(g.viewer);
  const profiles = await prisma.profile.findMany({ where: { userId: { in: roster.map((r) => r.userId) } } });
  const byId = new Map(profiles.map((p) => [p.userId, p]));
  return NextResponse.json(
    roster
      .map((r) => {
        const p = byId.get(r.userId);
        return { ...r, position: p?.position || "", honorable: Boolean(p?.honorable), honorableSeal: p?.honorableSeal ?? null, signatureImage: p?.signatureImage ?? null };
      })
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "ru")),
  );
}

async function handlePATCH(req: Request) {
  const g = await guardApi("staff");
  if (g.response) return g.response;
  const body = await req.json().catch(() => ({}));
  if (typeof body.userId !== "string") return NextResponse.json({ error: "Не указан сотрудник" }, { status: 400 });
  if (body.honorable !== undefined) {
    return NextResponse.json({ error: "Статус «Достопочтенный» присваивается и снимается в панели управления, в разделе «Состав»" }, { status: 400 });
  }
  const roster: RosterRow[] = await listRoster(g.viewer);
  const member = roster.find((r) => r.userId === body.userId);
  if (!member) return NextResponse.json({ error: "Сотрудника нет в составе" }, { status: 404 });

  const before = await prisma.profile.findUnique({ where: { userId: body.userId }, select: { honorable: true, position: true, honorableSeal: true } });
  const data: { position?: string } = {};
  if (typeof body.position === "string" && body.position.slice(0, 120) !== (before?.position ?? "")) data.position = body.position.slice(0, 120);
  if (!Object.keys(data).length) {
    return NextResponse.json({ userId: body.userId, honorable: Boolean(before?.honorable), honorableSeal: before?.honorableSeal ?? null, position: before?.position ?? "", changed: false });
  }

  const profile = await prisma.profile.upsert({ where: { userId: body.userId }, update: data, create: { userId: body.userId, ...data } });
  await botAudit(g.viewer, {
    action: "SITE_STAFF_POSITION_SET",
    entity: "profile",
    entityId: body.userId,
    summary: `Изменена должность на сайте: ${member.name}`,
    before: { position: before?.position ?? "" },
    after: { position: profile.position },
  });
  return NextResponse.json({ userId: profile.userId, honorable: profile.honorable, honorableSeal: profile.honorableSeal, position: profile.position, changed: true });
}

export const GET = apiRoute(handleGET);
export const PATCH = apiRoute(handlePATCH);
