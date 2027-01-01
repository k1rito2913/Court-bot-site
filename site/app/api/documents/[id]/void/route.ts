import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { botAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { longText, recordId } from "@/lib/validation";

async function handlePOST(req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("cases");
  if (g.response) return g.response;
  if (!recordId.safeParse(params.id).success) throw new ApiError("Документ не найден", 404);
  const body = await parseBody(req, z.object({ reason: longText(1000).optional() }));
  const document = await prisma.document.findUnique({ where: { id: params.id } });
  if (!document) throw new ApiError("Документ не найден", 404);
  if (document.deletedAt) throw new ApiError("Документ не найден", 404);
  if (document.voidedAt) throw new ApiError("Документ уже аннулирован", 409);
  const reason = body.reason || "Отозван руководством";
  const doc = await prisma.$transaction(async (tx) => {
    const claimed = await tx.document.updateMany({
      where: { id: document.id, voidedAt: null, deletedAt: null },
      data: { voidedAt: new Date(), voidReason: reason, locked: true, version: { increment: 1 } },
    });
    if (!claimed.count) throw new ApiError("Документ уже аннулирован или изменён. Обновите страницу.", 409);
    await tx.documentHistory.create({ data: { documentId: document.id, action: "Документ аннулирован", comment: reason, userId: g.viewer.userId } });
    return tx.document.findUniqueOrThrow({ where: { id: document.id } });
  });
  await botAudit(g.viewer, { action: "SITE_DOCUMENT_VOIDED", entity: "document", entityId: doc.id, summary: `Аннулирован документ «${doc.title}»: ${reason}` });
  return NextResponse.json(doc);
}

export const POST = apiRoute(handlePOST);
