import { NextResponse } from "next/server";
import { z } from "zod";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { documentCodeOf } from "@/lib/doc-content";
import { canSee, editLock } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { snapshotDocument } from "@/lib/revisions";
import { recordId } from "@/lib/validation";

export const dynamic = "force-dynamic";

// Версии акта.
export const GET = apiRoute<{ params: { id: string } }>(async (_req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  if (!recordId.safeParse(params.id).success) throw new ApiError("Документ не найден", 404);
  const doc = await prisma.document.findUnique({ where: { id: params.id }, select: { id: true, ownerId: true, deletedAt: true, version: true } });
  if (!doc || !canSee(g.viewer, doc)) throw new ApiError("Документ не найден", 404);
  const items = await prisma.documentRevision.findMany({
    where: { documentId: doc.id },
    orderBy: { createdAt: "desc" },
    select: { id: true, version: true, title: true, content: true, style: true, authorId: true, createdAt: true },
  });
  return NextResponse.json({ items, version: doc.version });
});

// Откат к версии.
export const POST = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const me = g.viewer;
  if (!recordId.safeParse(params.id).success) throw new ApiError("Документ не найден", 404);
  const { revisionId } = await parseBody(req, z.object({ revisionId: recordId }));

  const doc = await prisma.document.findUnique({ where: { id: params.id } });
  if (!doc || doc.deletedAt || !canSee(me, doc)) throw new ApiError("Документ не найден", 404);
  if (doc.ownerId !== me.userId && !me.canManageCases) throw new ApiError("Восстановить версию может только автор документа", 403);
  const lock = editLock(doc);
  if (lock) throw new ApiError(lock, 409);

  const updated = await prisma.$transaction(async (tx) => {
    const revision = await tx.documentRevision.findFirst({ where: { id: revisionId, documentId: doc.id } });
    if (!revision) throw new ApiError("Версия не найдена", 404);
    await snapshotDocument(tx, doc, me.userId);
    const result = await tx.document.updateMany({
      where: { id: doc.id, version: doc.version, locked: false, deletedAt: null, voidedAt: null },
      data: { title: revision.title, content: revision.content, documentCode: documentCodeOf(revision.content), style: revision.style, version: { increment: 1 } },
    });
    if (!result.count) throw new ApiError("Документ уже изменён в другом окне. Обновите страницу.", 409);
    await tx.documentHistory.create({
      data: { documentId: doc.id, action: `Восстановлена версия ${revision.version}`, userId: me.userId },
    });
    return tx.document.findUniqueOrThrow({ where: { id: doc.id } });
  });
  return NextResponse.json(updated);
});