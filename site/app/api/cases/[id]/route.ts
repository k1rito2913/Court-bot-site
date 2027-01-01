import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute } from "@/lib/api";
import { botCore } from "@/lib/bot/runtime";
import { caseAccess } from "@/lib/case-access";
import { getCase, hearingRules, listRoster, listStatuses } from "@/lib/cases";
import { documentVisibility } from "@/lib/documents";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ params: { id: string } }>(async (_req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const me = g.viewer;
  const item = await getCase(me, params.id);
  if (!item) throw new ApiError("Обращение не найдено", 404);
  const access = await caseAccess(me, params.id);
  const [statuses, documents, warrants, notes, evidence, motions, parties, board, roster] = await Promise.all([
    listStatuses(item.serverId),
    prisma.document.findMany({
      where: { caseId: item.id, ...documentVisibility(me) },
      orderBy: { createdAt: "desc" },
      select: { id: true, seq: true, title: true, documentNumber: true, ownerName: true, voidedAt: true, createdAt: true },
    }),
    prisma.warrant.findMany({ where: { caseId: item.id }, orderBy: { createdAt: "desc" } }),
    prisma.caseNote.findMany({ where: { caseId: item.id }, orderBy: { createdAt: "desc" } }),
    prisma.evidenceItem.findMany({ where: { caseId: item.id }, orderBy: { createdAt: "asc" } }),
    prisma.motion.findMany({ where: { caseId: item.id }, orderBy: { createdAt: "desc" } }),
    prisma.caseParty.findMany({ where: { caseId: item.id }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    prisma.caseBoard.findUnique({ where: { caseId: item.id } }),
    listRoster(me) as Promise<{ userId: string; name: string; positions: string[] }[]>,
  ]);
  const profiles = await prisma.profile.findMany({ where: { userId: { in: roster.map((r) => r.userId) } }, select: { userId: true, position: true, signatureImage: true } });
  const byUser = new Map(profiles.map((p) => [p.userId, p]));
  const fallback = item.assignments.find((a: { isPresiding: boolean }) => a.isPresiding) || item.assignments[0];
  const presiding = board?.presidingUserId
    ? { userId: board.presidingUserId, name: board.presidingName, position: board.presidingPosition }
    : fallback
      ? { userId: fallback.userId, name: fallback.name, position: byUser.get(fallback.userId)?.position || roster.find((r) => r.userId === fallback.userId)?.positions[0] || "" }
      : null;
  return NextResponse.json({
    ...item,
    canManage: access.canManage,
    canWork: access.canWork,
    access,
    statuses,
    documents,
    warrants,
    notes,
    evidence,
    motions,
    parties,
    presiding,
    roster: roster.map((r) => ({ userId: r.userId, name: r.name, position: byUser.get(r.userId)?.position || r.positions[0] || "", positions: r.positions, signatureImage: byUser.get(r.userId)?.signatureImage || null })),
    courtName: (await prisma.setting.findUnique({ where: { id: "main" } }))?.courtName || "",
    timezone: me.serverTimezone,
    places: botCore().HEARING_PLACES,
    hearingRules: hearingRules(),
  });
});

export const PATCH = apiRoute(async () => NextResponse.json({ error: "Используйте /status и /hearing" }, { status: 405 }));

export const DELETE = apiRoute(async () => NextResponse.json({ error: "Обращения удаляются только в панели управления" }, { status: 405 }));
