import { NextResponse } from "next/server";
import { z } from "zod";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute, parseBody, parseQuery } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { caseBrief } from "@/lib/cases";
import { MAX_CONTENT_LENGTH, documentCodeOf, normalizeContent } from "@/lib/doc-content";
import { assertDocumentStyleAllowed } from "@/lib/document-styles";
import { withVerifiedSigners } from "@/lib/document-signers";
import { documentVisibility } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { renderEntity } from "@/lib/render/store";
import { oneOf, optionalFilter, pageQuery, pageResult, recordId, skipTake, text, uuid } from "@/lib/validation";

// Акты.
export const dynamic = "force-dynamic";

const listSelect = {
  id: true,
  title: true,
  documentType: true,
  documentNumber: true,
  documentCode: true,
  caseId: true,
  caseTitle: true,
  ownerId: true,
  ownerName: true,
  voidedAt: true,
  confidential: true,
  filedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const listQuery = pageQuery.extend({
  q: text(120).optional(),
  caseId: optionalFilter(uuid),
  mine: optionalFilter(z.enum(["0", "1"])),
  scope: oneOf(["default", "registry"] as const, "default"),
});

export const GET = apiRoute(async (req) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const query = parseQuery(req, listQuery);

  const where = {
    ...documentVisibility(g.viewer),
    ...(query.caseId ? { caseId: query.caseId } : {}),
    ...(query.mine === "1" ? { ownerId: g.viewer.userId } : {}),
    ...(query.q
      ? {
          OR: [
            { documentCode: { contains: query.q, mode: "insensitive" as const } },
            { title: { contains: query.q, mode: "insensitive" as const } },
            { documentNumber: { contains: query.q, mode: "insensitive" as const } },
            { caseTitle: { contains: query.q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const [items, total] = await prisma.$transaction([
    prisma.document.findMany({
      where,
      select: listSelect,
      orderBy: query.scope === "registry" ? { updatedAt: "desc" } : { createdAt: "desc" },
      ...skipTake(query),
    }),
    prisma.document.count({ where }),
  ]);
  return NextResponse.json(pageResult(items, total, query));
});

const createBody = z.object({
  templateId: recordId.optional(),
  bookmarkId: z.string().uuid().optional(),
  title: text(200).optional(),
  documentType: text(80).optional(),
  style: z.string().max(40).optional(),
  content: z.string().max(MAX_CONTENT_LENGTH, "Документ слишком большой"),
  caseId: uuid.nullable().optional(),
  confidential: z.boolean().optional(),
});

// Создание акта.
export const POST = apiRoute(async (req) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const limited = rateLimit(req, "write", `documents:${g.viewer.userId}`);
  if (limited) return limited;
  const me = g.viewer;
  const body = await parseBody(req, createBody);

  const template = body.templateId
    ? await prisma.template.findUnique({ where: { id: body.templateId }, select: { id: true, name: true, documentType: true, style: true } })
    : null;
  if (body.templateId && !template) throw new ApiError("Шаблон не найден", 404);

  let style: string;
  try {
    style = assertDocumentStyleAllowed(me.legacyRole, body.style ?? template?.style);
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "Оформление недоступно", 403);
  }

  if (body.bookmarkId) {
    const bookmark = await prisma.$queryRaw<{ userId: string; documentId: string | null }[]>`
      SELECT "userId", "documentId" FROM "site"."Bookmark" WHERE "id" = ${body.bookmarkId}`;
    if (!bookmark[0] || bookmark[0].userId !== me.userId) throw new ApiError("Закладка не найдена", 404);
    if (bookmark[0].documentId) {
      const existing = await prisma.document.findUnique({ where: { id: bookmark[0].documentId } });
      if (existing && !existing.deletedAt) throw new ApiError("У этой закладки уже есть акт — обновите страницу", 409);
    }
  }

  const content = await withVerifiedSigners(me, body.content);
  const code = documentCodeOf(content);
  const numberFree = code ? !(await prisma.document.findFirst({ where: { documentNumber: code }, select: { id: true } })) : false;

  const linked = body.caseId ? await caseBrief(body.caseId) : null;
  if (body.caseId && !linked) throw new ApiError("Обращение не найдено", 404);

  const title = (body.title ?? normalizeContent(content).title).replace(/\s+/g, " ").trim() || template?.name || "Документ";
  const doc = await prisma.$transaction(async (tx) => {
    const created = await tx.document.create({
      data: {
        serverId: me.serverId,
        title,
        documentType: template?.documentType || body.documentType || "Акт",
        content,
        style,
        ownerId: me.userId,
        ownerName: me.displayName,
        templateId: template?.id ?? null,
        caseId: linked?.id ?? null,
        caseTitle: linked?.title ?? null,
        documentCode: code,
        documentNumber: numberFree ? code : null,
        filedAt: new Date(),
        filedBy: me.displayName,
        confidential: body.confidential ?? false,
      },
    });
    await tx.documentHistory.create({ data: { documentId: created.id, action: "Акт создан", userId: me.userId } });
    if (body.bookmarkId) {
      await tx.$executeRaw`UPDATE "site"."Bookmark" SET "documentId" = ${created.id} WHERE "id" = ${body.bookmarkId} AND "userId" = ${me.userId}`;
    }
    return created;
  });

  await botAudit(me, {
    action: "SITE_DOCUMENT_CREATED",
    entity: "document",
    entityId: doc.id,
    summary: `Оформлен акт «${title}»${doc.documentNumber ? ` № ${doc.documentNumber}` : ""} (сайт)`,
    after: { title, documentNumber: doc.documentNumber, caseId: linked?.id ?? null, style },
  });

  const render = await renderEntity("document", doc.id).catch((error: unknown) => {
    console.error("[site] Рендер акта:", error instanceof Error ? error.message : error);
    return null;
  });
  const owner = await prisma.profile.findUnique({ where: { userId: me.userId } });
  return NextResponse.json(
    {
      id: doc.id,
      seq: doc.seq,
      version: doc.version,
      documentNumber: doc.documentNumber,
      filedBy: doc.filedBy,
      voidedAt: null,
      canEdit: true,
      owner: { id: me.userId, name: doc.ownerName, honorable: Boolean(owner?.honorable), honorableSeal: owner?.honorableSeal ?? null },
      render,
    },
    { status: 201 },
  );
});
