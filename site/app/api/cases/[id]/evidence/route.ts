import { NextResponse } from "next/server";
import { z } from "zod";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { caseAccess } from "@/lib/case-access";
import { caseBrief } from "@/lib/cases";
import { claimExhibitNumber, nextExhibitNumber } from "@/lib/numbering";
import { prisma } from "@/lib/prisma";
import { longText, recordId, requiredText, text, uuid } from "@/lib/validation";
import { snapshotRows } from "@/lib/snapshot";

export const dynamic = "force-dynamic";

const DENIED = "Работать с обращением может судья, назначенный на него, судья коллегии, секретарь заседания или руководство";

const createBody = z.object({
  exhibit: text(20).optional(),
  title: requiredText(200, "Укажите наименование доказательства"),
  note: longText(2000).optional(),
  link: text(500).optional(),
  heldBy: text(160).optional(),
  status: text(60).optional(),
});

export const POST = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  if (!(await caseAccess(g.viewer, caseId)).canWork) throw new ApiError(DENIED, 403);
  if (!(await caseBrief(caseId))) throw new ApiError("Обращение не найдено", 404);
  const body = await parseBody(req, createBody);

  const item = await prisma.$transaction(async (tx) => {
    const exhibit = body.exhibit ? await claimExhibitNumber(tx, caseId, body.exhibit) : await nextExhibitNumber(tx, caseId);
    if (!exhibit) throw new ApiError(`Номер ${body.exhibit} уже присвоен другому доказательству по этому обращению`, 409);
    return tx.evidenceItem.create({
      data: {
        caseId,
        exhibit,
        title: body.title,
        note: body.note || "",
        link: body.link || "",
        heldBy: body.heldBy || g.viewer.displayName,
        status: body.status || "На хранении",
      },
    });
  });
  await botAudit(g.viewer, {
    action: "SITE_EVIDENCE_ADDED",
    entity: "case",
    entityId: caseId,
    summary: `Приобщено доказательство ${item.exhibit}: ${item.title}`,
    after: { evidenceId: item.id, exhibit: item.exhibit, heldBy: item.heldBy },
  });
  return NextResponse.json(item, { status: 201 });
});

const patchBody = z.object({
  id: recordId,
  status: text(60).optional(),
  heldBy: text(160).optional(),
  note: longText(2000).optional(),
  link: text(500).optional(),
});

export const PATCH = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  if (!(await caseAccess(g.viewer, caseId)).canWork) throw new ApiError(DENIED, 403);
  const body = await parseBody(req, patchBody);
  const evidence = await prisma.evidenceItem.findFirst({ where: { id: body.id, caseId }, select: { exhibit: true, title: true } });
  const result = await prisma.evidenceItem.updateMany({
    where: { id: body.id, caseId },
    data: { status: body.status, heldBy: body.heldBy, note: body.note, link: body.link },
  });
  if (!result.count) throw new ApiError("Доказательство не найдено", 404);
  await botAudit(g.viewer, {
    action: "SITE_EVIDENCE_UPDATED",
    entity: "case",
    entityId: caseId,
    summary: `Изменено доказательство${evidence ? ` ${evidence.exhibit}: ${evidence.title}` : ""}${body.status ? ` — ${body.status}` : ""}`,
    after: { evidenceId: body.id, status: body.status, heldBy: body.heldBy },
  });
  return NextResponse.json(result);
});

export const DELETE = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("cases");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  const id = recordId.safeParse(new URL(req.url).searchParams.get("evidenceId"));
  if (!id.success) throw new ApiError("Не указано доказательство", 400);
  const copy = await snapshotRows("site_evidence", id.data);
  const removed = await prisma.evidenceItem.deleteMany({ where: { id: id.data, caseId } });
  if (removed.count) {
    await botAudit(g.viewer, {
      action: "SITE_EVIDENCE_REMOVED",
      entity: "case",
      entityId: caseId,
      summary: `Удалено доказательство${
        (copy?.snapshot[0]?.rows[0] as { title?: string } | undefined)?.title ? `: «${(copy!.snapshot[0]!.rows[0] as { title: string }).title}»` : ""
      }`,
      before: { evidenceId: id.data, ...(copy ?? {}) },
    });
  }
  return NextResponse.json({ ok: true });
});
