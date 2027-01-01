import { NextResponse } from "next/server";
import { z } from "zod";
import { guardApi } from "@/lib/access";
import { ApiError, VERSION_CONFLICT, apiRoute, conflict, parseBody } from "@/lib/api";
import { caseBrief } from "@/lib/cases";
import { assertDocumentStyleAllowed } from "@/lib/document-styles";
import { withVerifiedSigners } from "@/lib/document-signers";
import { botAudit, botAuditSession } from "@/lib/audit";
import { canEditDocument, canRead, canSee, editLock } from "@/lib/documents";
import { MAX_CONTENT_LENGTH, documentCodeOf } from "@/lib/doc-content";
import { prisma } from "@/lib/prisma";
import { renderEntity } from "@/lib/render/store";
import { snapshotDocument } from "@/lib/revisions";
import { numberOrId, recordId, text, uuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ params: { id: string } }>(async (_req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  if (!recordId.safeParse(params.id).success) throw new ApiError("Документ не найден", 404);
  const doc = await prisma.document.findUnique({
    where: numberOrId(params.id),
    include: { history: { orderBy: { createdAt: "desc" } }, template: { select: { id: true, seq: true, name: true } } },
  });
  if (!doc || !canRead(g.viewer, doc)) throw new ApiError("Документ не найден", 404);
  const owner = await prisma.profile.findUnique({ where: { userId: doc.ownerId } });
  const visible: Record<string, unknown> = { ...doc };
  for (const key of ["verificationCode", "status", "approvalStatus", "reviewedBy", "reviewedAt", "rejectionReason", "approvedAt"]) delete visible[key];
  return NextResponse.json({
    ...visible,
    owner: { id: doc.ownerId, name: doc.ownerName, honorable: Boolean(owner?.honorable), honorableSeal: owner?.honorableSeal ?? null },
    canEdit: canEditDocument(g.viewer, doc),
    isOwner: doc.ownerId === g.viewer.userId,
  });
});

const patchBody = z.object({
  title: text(200).optional(),
  documentType: text(80).optional(),
  content: z.string().max(MAX_CONTENT_LENGTH, "Документ слишком большой").optional(),
  style: z.string().max(40).optional(),
  confidential: z.boolean().optional(),
  caseId: uuid.nullable().optional(),
  // Версия обязательна.
  version: z.coerce.number({ message: "Не указана версия документа" }).int().positive(),
});

const STALE = "Документ уже изменён в другом окне или другим пользователем. Ваши правки не сохранены — откройте актуальную версию или сохраните свой вариант поверх неё.";

const EDIT_FIELDS = ["title", "documentType", "content", "style", "confidential", "caseId"] as const;

// Сам текст акта в журнал не копируем.
const editSnapshot = (doc: { title: string; documentType: string; content: string | null; style: string | null; confidential: boolean; caseId: string | null; version: number }) => ({
  title: doc.title,
  documentType: doc.documentType,
  contentLength: doc.content?.length ?? 0,
  style: doc.style,
  confidential: doc.confidential,
  caseId: doc.caseId,
  version: doc.version,
});

export const PATCH = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const me = g.viewer;
  if (!recordId.safeParse(params.id).success) throw new ApiError("Документ не найден", 404);
  const body = await parseBody(req, patchBody);

  const current = await prisma.document.findUnique({ where: { id: params.id } });
  if (!current || !canSee(me, current) || current.deletedAt) throw new ApiError("Документ не найден", 404);
  if (current.ownerId !== me.userId) throw new ApiError("Редактировать документ может только его автор", 403);
  const lock = editLock(current);
  if (lock) throw new ApiError(lock, 409);
  if (body.version !== current.version) throw conflict(STALE, VERSION_CONFLICT);

  let style: string | undefined;
  if (body.style && me.isLeadership) {
    try {
      style = assertDocumentStyleAllowed(me.legacyRole, body.style);
    } catch (error) {
      throw new ApiError(error instanceof Error ? error.message : "Оформление недоступно", 403);
    }
  }
  let caseLink: { caseId: string | null; caseTitle: string | null } | undefined;
  if (body.caseId !== undefined) {
    const linked = body.caseId ? await caseBrief(body.caseId) : null;
    if (body.caseId && !linked) throw new ApiError("Обращение не найдено", 404);
    caseLink = { caseId: linked?.id ?? null, caseTitle: linked?.title ?? null };
  }
  const content = body.content === undefined ? undefined : await withVerifiedSigners(me, body.content);
  let numbering: { documentNumber: string | null } | undefined;
  if (content !== undefined) {
    const code = documentCodeOf(content);
    if (!code) numbering = { documentNumber: null };
    else if (code !== current.documentNumber) {
      const taken = await prisma.document.findFirst({ where: { documentNumber: code, NOT: { id: current.id } }, select: { id: true } });
      if (!taken) numbering = { documentNumber: code };
    }
  }

  const doc = await prisma.$transaction(async (tx) => {
    if (content !== undefined && content !== current.content) await snapshotDocument(tx, current, me.userId);
    const updated = await tx.document.updateMany({
      where: { id: params.id, version: current.version, locked: false, deletedAt: null, voidedAt: null },
      data: {
        title: body.title,
        documentType: body.documentType,
        content,
        ...(content !== undefined ? { documentCode: documentCodeOf(content) } : {}),
        ...(numbering ?? {}),
        style,
        confidential: body.confidential,
        ...(caseLink ?? {}),
        version: { increment: 1 },
      },
    });
    if (!updated.count) throw conflict(STALE, VERSION_CONFLICT);
    return tx.document.findUniqueOrThrow({ where: { id: params.id } });
  });
  // Запись видна только в журнале среды разработчика, частые сохранения собираются в одну.
  if (EDIT_FIELDS.some((field) => current[field] !== doc[field])) {
    await botAuditSession(me, {
      action: "SITE_DOCUMENT_UPDATED",
      entity: "document",
      entityId: doc.id,
      summary: `Изменён акт ${doc.documentNumber || "без номера"} «${doc.title}»`,
      before: editSnapshot(current),
      after: editSnapshot(doc),
    });
  }
  const render = await renderEntity("document", doc.id).catch((error: unknown) => {
    console.error("[site] Рендер акта:", error instanceof Error ? error.message : error);
    return null;
  });
    return NextResponse.json({ ...doc, render });
});

// Удаление акта.
export const DELETE = apiRoute<{ params: { id: string } }>(async (_req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const me = g.viewer;
  if (!recordId.safeParse(params.id).success) throw new ApiError("Документ не найден", 404);
  const doc = await prisma.document.findUnique({ where: { id: params.id } });
  if (!doc || doc.deletedAt || !canSee(me, doc)) throw new ApiError("Документ не найден", 404);
  if (!me.canManageCases) throw new ApiError("Удалять акты может лидер или заместитель с правом «Рабочее пространство»", 403);
  if (doc.voidedAt) throw new ApiError("Аннулированный акт не удаляется", 409);
  await prisma.$transaction(async (tx) => {
    const removed = await tx.document.updateMany({
      where: { id: doc.id, version: doc.version, deletedAt: null, voidedAt: null },
      data: { deletedAt: new Date(), locked: true, version: { increment: 1 } },
    });
    if (!removed.count) throw new ApiError("Документ уже изменён или удалён. Обновите страницу.", 409);
    await tx.documentHistory.create({ data: { documentId: doc.id, action: "Акт удалён", userId: me.userId } });
  });
  await botAudit(me, {
    action: "SITE_DOCUMENT_DELETED",
    entity: "document",
    entityId: doc.id,
    summary: `Удалён акт ${doc.documentNumber || "без номера"} «${doc.title}»`,
    before: { locked: doc.locked },
  });
  return NextResponse.json({ ok: true });
});
