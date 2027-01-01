import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { caseAccess } from "@/lib/case-access";
import { caseBrief } from "@/lib/cases";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { MOTION_STATUSES } from "@/lib/sentence";
import { longText, oneOf, recordId, requiredText, uuid } from "@/lib/validation";

const DENIED = "Работать с обращением может судья, назначенный на него, судья коллегии, секретарь заседания или руководство";

async function handlePOST(req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  if (!(await caseAccess(g.viewer, caseId)).canWork) throw new ApiError(DENIED, 403);
  if (!(await caseBrief(caseId))) throw new ApiError("Обращение не найдено", 404);
  const body = await parseBody(req, z.object({ title: requiredText(200, "Укажите ходатайство"), body: longText(4000).optional() }));
  const item = await prisma.motion.create({
    data: { caseId, title: body.title, body: body.body || "", author: g.viewer.displayName, authorId: g.viewer.userId },
  });
  await botAudit(g.viewer, {
    action: "SITE_MOTION_FILED",
    entity: "case",
    entityId: caseId,
    summary: `Подано ходатайство «${item.title}»`,
    after: { motionId: item.id },
  });
  return NextResponse.json(item, { status: 201 });
}

async function handlePATCH(req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  if (!(await caseAccess(g.viewer, caseId)).canManage) {
    throw new ApiError("Резолюцию выносит судья, назначенный на обращение, председательствующий или руководство", 403);
  }
  const body = await parseBody(
    req,
    z.object({ id: recordId, status: oneOf(["FILED", "GRANTED", "DENIED"] as const, "FILED").optional(), resolution: longText(2000).optional() }),
  );
  const motion = await prisma.motion.findFirst({ where: { id: body.id, caseId }, select: { title: true } });
  const result = await prisma.motion.updateMany({
    where: { id: body.id, caseId },
    data: { status: body.status, resolution: body.resolution, decidedBy: g.viewer.displayName },
  });
  if (!result.count) throw new ApiError("Ходатайство не найдено", 404);
  await botAudit(g.viewer, {
    action: "SITE_MOTION_RESOLVED",
    entity: "case",
    entityId: caseId,
    summary: `Решение по ходатайству «${motion?.title ?? "—"}»: ${body.status ? (MOTION_STATUSES[body.status] ?? body.status) : "без смены статуса"}`,
    after: { motionId: body.id, status: body.status },
  });
  return NextResponse.json({ ok: true });
}

export const POST = apiRoute(handlePOST);
export const PATCH = apiRoute(handlePATCH);
