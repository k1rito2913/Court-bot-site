import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { caseAccess } from "@/lib/case-access";
import { listRoster } from "@/lib/cases";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { uuid } from "@/lib/validation";

async function handlePATCH(req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  const access = await caseAccess(g.viewer, caseId);
  if (!access.canChangePresiding) throw new ApiError("Председательствующего назначает судья по обращению или руководство", 403);
  const body = await parseBody(req, z.object({ presidingUserId: uuid.nullable().optional() }));
  const userId = body.presidingUserId || null;
  let name = "";
  let position = "";
  if (userId) {
    const roster: { userId: string; name: string; positions: string[] }[] = await listRoster(g.viewer);
    const found = roster.find((r) => r.userId === userId);
    if (!found) throw new ApiError("Судьи нет в составе суда", 404);
    const profile = await prisma.profile.findUnique({ where: { userId }, select: { position: true } });
    name = found.name;
    position = profile?.position || found.positions[0] || "";
  }
  const board = await prisma.caseBoard.upsert({
    where: { caseId },
    update: { presidingUserId: userId, presidingName: name, presidingPosition: position },
    create: { caseId, presidingUserId: userId, presidingName: name, presidingPosition: position },
  });
  await botAudit(g.viewer, {
    action: "SITE_CASE_PRESIDING_SET",
    entity: "case",
    entityId: caseId,
    summary: userId ? `Председательствующий по заседанию: ${name}` : "Председательствующий по заседанию снят",
    after: { presidingUserId: userId },
  });
  return NextResponse.json(board);
}

export const PATCH = apiRoute(handlePATCH);
