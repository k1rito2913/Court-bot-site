import { NextResponse, after } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { parseCourtDateTime } from "@/lib/timezone";
import { z } from "zod";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute, parseBody, parseQuery, withUniqueConflict } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { caseBrief } from "@/lib/cases";
import { signatureForName } from "@/lib/document-signers";
import { canAuthorizeSpecialWarrant } from "@/lib/immunity";
import { nextExhibitNumber } from "@/lib/numbering";
import { prisma } from "@/lib/prisma";
import { renderEntity } from "@/lib/render/store";
import {
  WARRANT_STATUSES,
  WARRANT_STATUS_IDS,
  canWarrantTransition,
  defaultWarrantExpiry,
  effectiveWarrantStatus,
  isFinalWarrantStatus,
  normalizeWarrantType,
  COURT_BODY_IDS,
  resolveCourtBody,
  warrantKind,
} from "@/lib/warrants";
import { longText, optionalFilter, pageQuery, pageResult, recordId, requiredText, skipTake, text, uuid, warrantNumber } from "@/lib/validation";

export const dynamic = "force-dynamic";

const listQuery = pageQuery.extend({
  status: optionalFilter(z.enum(WARRANT_STATUS_IDS, { message: "Неизвестный статус" })),
  type: optionalFilter(z.string().max(20)),
  q: text(120).optional(),
});

async function renderWarrants(ids: string[]) {
  for (const id of ids) {
    await renderEntity("warrant", id).catch((error: unknown) => console.error("[site] Рендер ордера:", error instanceof Error ? error.message : error));
  }
}

export const GET = apiRoute(async (req) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const query = parseQuery(req, listQuery);

  const expired = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "site"."Warrant" SET "status" = 'EXPIRED', "version" = "version" + 1 WHERE "status" = 'ACTIVE' AND "expiresAt" < NOW() RETURNING "id"`;
  if (expired.length) after(() => renderWarrants(expired.map((row) => row.id)));

  const like = query.q ? { contains: query.q, mode: "insensitive" as const } : null;
  const where = {
    AND: [
      query.status ? { status: query.status } : {},
      query.type ? { type: normalizeWarrantType(query.type) } : {},
      like ? { OR: [{ number: like }, { subject: like }, { location: like }] } : {},
    ],
  };
  const [items, total] = await prisma.$transaction([
    prisma.warrant.findMany({ where, orderBy: { createdAt: "desc" }, ...skipTake(query) }),
    prisma.warrant.count({ where }),
  ]);
  return NextResponse.json(pageResult(items.map((w) => ({ ...w, case: w.caseId ? { id: w.caseId, title: w.caseTitle } : null })), total, query));
});

// Подпись из профиля.
async function ownSignature(userId: string): Promise<string | null> {
  const profile = await prisma.profile.findUnique({ where: { userId }, select: { signatureImage: true } });
  return profile?.signatureImage ?? null;
}

const createBody = z.object({
  number: warrantNumber,
  sign: z.boolean().optional(),
  subject: requiredText(200, "Укажите лицо, территорию или объект ордера"),
  type: z.string().max(20).optional(),
  reason: longText(2000).optional(),
  location: text(200).optional(),
  radius: text(80).optional(),
  scope: longText(1000).optional(),
  executors: text(300).optional(),
  issuedBy: text(120).optional(),
  issuerPosition: text(160).optional(),
  issuerBody: z.enum(COURT_BODY_IDS).optional(),
  expiresAt: z.string().max(40).optional(),
  agency: text(120).optional(),
  subjectOffice: text(80).optional(),
  caseId: uuid.nullable().optional(),
});

export const POST = apiRoute(async (req) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const limited = rateLimit(req, "write", "warrants");
  if (limited) return limited;
  const me = g.viewer;
  const body = await parseBody(req, createBody);

  const type = normalizeWarrantType(body.type);
  const special = canAuthorizeSpecialWarrant(type, body.subjectOffice || "", me.legacyRole);
  if (!special.ok) throw new ApiError(special.error || "Ордер этого вида вам недоступен", 403);
  const linked = body.caseId ? await caseBrief(body.caseId) : null;
  if (body.caseId && !linked) throw new ApiError("Обращение не найдено", 404);
  const kind = warrantKind(type);
  const issuerBody = resolveCourtBody(me.legacyRole, body.issuerBody, linked?.title);
  const parsedExpiry = body.expiresAt ? parseCourtDateTime(body.expiresAt) : undefined;
  if (body.expiresAt && !parsedExpiry) throw new ApiError("Некорректный срок действия ордера", 400);
  const expiresAt = parsedExpiry ?? defaultWarrantExpiry(type);

  const issuedBy = body.issuedBy || me.profile.signerName || me.displayName;
  const issuerSignature = await signatureForName(me, issuedBy);
  const item = await withUniqueConflict("Ордер с таким номером уже есть", () =>
    prisma.warrant.create({
      data: {
        serverId: me.serverId,
        number: body.number,
        issuerSignature,
        type,
        subject: body.subject,
        reason: body.reason || "",
        location: body.location || "",
        radius: body.radius || "",
        scope: body.scope || "",
        executors: body.executors || kind.executors,
        issuerBody,
        issuerPosition: body.issuerPosition || me.profile.signerPosition || me.profile.position || me.positions[0] || "",
        expiresAt,
        issuedBy,
        issuedById: me.userId,
        agency: body.agency || "",
        subjectOffice: body.subjectOffice || "",
        caseId: linked?.id ?? null,
        caseTitle: linked?.title ?? null,
      },
    }),
  );
  await botAudit(me, {
    action: "SITE_WARRANT_ISSUED",
    entity: "warrant",
    entityId: item.id,
    summary: `Выдан ордер ${item.number} — ${item.subject} (сайт)`,
    after: { number: item.number, type: item.type, subject: item.subject, issuedBy: item.issuedBy, caseId: item.caseId },
  });
  const render = await renderEntity("warrant", item.id).catch((error: unknown) => {
    console.error("[site] Рендер ордера:", error instanceof Error ? error.message : error);
    return null;
  });
  return NextResponse.json({ ...item, render }, { status: 201 });
});

const patchBody = z.object({
  id: recordId,
  number: warrantNumber.optional(),
  caseId: uuid.nullable().optional(),
  sign: z.boolean().optional(),
  status: z.enum(WARRANT_STATUS_IDS, { message: "Неизвестный статус" }).optional(),
  reason: longText(2000).optional(),
  location: text(200).optional(),
  scope: longText(1000).optional(),
  agency: text(120).optional(),
  executedBy: text(160).optional(),
  executionReport: longText(4000).optional(),
  seizedItems: longText(2000).optional(),
  extendHours: z.coerce.number().int().min(1).max(720).optional(),
});

// Правка ордера.
export const PATCH = apiRoute(async (req) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const me = g.viewer;
  const body = await parseBody(req, patchBody);

  const current = await prisma.warrant.findUnique({ where: { id: body.id } });
  if (!current) throw new ApiError("Ордер не найден", 404);
  const byIssuer = current.issuedById === me.userId;
  if (!byIssuer && !me.canManageCases) throw new ApiError("Изменять ордер может выдавший его судья или руководство с правом «Рабочее пространство»", 403);

  const data: Record<string, unknown> = {};
  const from = effectiveWarrantStatus(current);
  if (body.status && body.status !== from) {
    if (!canWarrantTransition(from, body.status)) {
      throw new ApiError(`Нельзя перевести ордер из статуса «${WARRANT_STATUSES[from] || from}» в «${WARRANT_STATUSES[body.status]}»`, 409);
    }
    data.status = body.status;
    if (body.status === "EXECUTED") data.executedAt = new Date();
  }
  for (const field of ["reason", "location", "scope", "agency", "executedBy", "executionReport", "seizedItems"] as const) {
    if (body[field] !== undefined) data[field] = body[field];
  }
  if (body.number !== undefined && body.number !== current.number) data.number = body.number;
  if (body.caseId !== undefined && body.caseId !== current.caseId) {
    const linked = body.caseId ? await caseBrief(body.caseId) : null;
    if (body.caseId && !linked) throw new ApiError("Обращение не найдено", 404);
    data.caseId = linked?.id ?? null;
    data.caseTitle = linked?.title ?? null;
  }
  if (body.sign !== undefined) {
    // Подпись снять нельзя.
    if (!body.sign) throw new ApiError("Подпись ордера обязательна — снять её нельзя", 400);
    if (current.issuedById !== me.userId) throw new ApiError("Подпись ордера — подпись выдавшего его судьи", 403);
    const next = await ownSignature(me.userId);
    if (next && next !== current.issuerSignature) data.issuerSignature = next;
  }
  if (body.extendHours) {
    if (isFinalWarrantStatus(from)) throw new ApiError(`Срок ордера в статусе «${WARRANT_STATUSES[from] || from}» не продлевается`, 409);
    const base = current.expiresAt && current.expiresAt > new Date() ? current.expiresAt : new Date();
    data.extendedUntil = new Date(base.getTime() + body.extendHours * 3600 * 1000);
    data.expiresAt = data.extendedUntil;
  }
  const executedNow = data.status === "EXECUTED";
  if (!Object.keys(data).length) return NextResponse.json(current);

  const item = await withUniqueConflict("Ордер с таким номером уже есть", () => prisma.$transaction(async (tx) => {
    const claimed = await tx.warrant.updateMany({ where: { id: current.id, status: current.status }, data });
    if (!claimed.count) throw new ApiError("Ордер уже изменён. Обновите страницу.", 409);
    await tx.$executeRaw`UPDATE "site"."Warrant" SET "version" = "version" + 1 WHERE "id" = ${current.id}`;
    const updated = await tx.warrant.findUniqueOrThrow({ where: { id: current.id } });
    if (executedNow && updated.caseId && body.seizedItems) {
      await tx.evidenceItem.create({
        data: {
          caseId: updated.caseId,
          exhibit: await nextExhibitNumber(tx, updated.caseId),
          title: `Изъято по ${updated.number}`,
          note: body.seizedItems,
          heldBy: body.executedBy || me.displayName,
        },
      });
    }
    return updated;
  }));

  await botAudit(me, { action: "SITE_WARRANT_UPDATED", entity: "warrant", entityId: item.id, summary: `Ордер ${item.number}: ${WARRANT_STATUSES[item.status] || item.status}`, before: { number: current.number, caseId: current.caseId, signed: Boolean(current.issuerSignature) }, after: { number: item.number, caseId: item.caseId, signed: Boolean(item.issuerSignature) } });
  const render = await renderEntity("warrant", item.id).catch((error: unknown) => {
    console.error("[site] Рендер ордера:", error instanceof Error ? error.message : error);
    return null;
  });
  return NextResponse.json({ ...item, render });
});
