import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { apiRoute } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { snapshotRows } from "@/lib/snapshot";
import { effectiveWarrantStatus } from "@/lib/warrants";

async function handleGET(_req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const item = await prisma.warrant.findUnique({ where: { id: params.id } });
  if (!item) return NextResponse.json({ error: "Ордер не найден" }, { status: 404 });
  const status = effectiveWarrantStatus(item);
  return NextResponse.json({
    ...item,
    status,
    case: item.caseId ? { id: item.caseId, title: item.caseTitle, number: item.caseTitle } : null,
    canManage: item.issuedById === g.viewer.userId || g.viewer.canManageCases,
    canDelete: g.viewer.canManageCases,
  });
}

// Удаление ордера.
async function handleDELETE(_req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const item = await prisma.warrant.findUnique({ where: { id: params.id } });
  if (!item) return NextResponse.json({ error: "Ордер не найден" }, { status: 404 });
  if (!g.viewer.canManageCases) return NextResponse.json({ error: "Удалять ордера может лидер или заместитель с правом «Рабочее пространство»" }, { status: 403 });
  const copy = await snapshotRows("site_warrants", item.id);
  const removed = await prisma.$transaction(async (tx) => {
    const deleted = await tx.warrant.deleteMany({ where: { id: item.id } });
    if (deleted.count) await tx.$executeRaw`DELETE FROM "site"."RenderedImage" WHERE "entityType" = 'warrant' AND "entityId" = ${item.id}`;
    return deleted.count;
  });
  if (!removed) return NextResponse.json({ error: "Ордер уже удалён" }, { status: 409 });
  await botAudit(g.viewer, { action: "SITE_WARRANT_DELETED", entity: "warrant", entityId: item.id, summary: `Удалён ордер: ${item.number} — ${item.subject}`, before: copy });
  return NextResponse.json({ ok: true });
}

export const GET = apiRoute(handleGET);
export const DELETE = apiRoute(handleDELETE);
