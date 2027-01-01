import { NextResponse } from "next/server";
import { z } from "zod";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { PARTY_ROLE_LABEL } from "@/lib/party-roles";
import { botPrisma } from "@/lib/bot/runtime";
import { caseAccess } from "@/lib/case-access";
import { caseBrief, listRoster } from "@/lib/cases";
import { prisma } from "@/lib/prisma";
import { discordId, longText, partyRole, recordId, requiredText, text, uuid } from "@/lib/validation";
import { snapshotRows } from "@/lib/snapshot";

export const dynamic = "force-dynamic";

// Участники дела.
export const GET = apiRoute<{ params: { id: string } }>(async (_req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  if (!(await caseBrief(caseId))) throw new ApiError("Обращение не найдено", 404);
  return NextResponse.json(await prisma.caseParty.findMany({ where: { caseId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }));
});

async function discordLink(input: { discordUserId?: string | null; discordName?: string | null }) {
  const id = input.discordUserId?.trim() || null;
  if (!id) return { discordUserId: null, discordName: "", userId: null as string | null };
  const user = await botPrisma().user.findUnique({ where: { discordUserId: id }, select: { id: true, username: true, globalName: true } });
  return {
    discordUserId: id,
    discordName: (input.discordName || user?.globalName || user?.username || "").slice(0, 120),
    userId: user?.id ?? null,
  };
}

const createBody = z.object({
  role: partyRole.optional().transform((value) => value ?? "OTHER"),
  name: requiredText(160, "Укажите имя и фамилию"),
  passport: text(40).optional(),
  position: text(160).optional(),
  note: longText(300).optional(),
  userId: uuid.nullable().optional(),
  discordUserId: discordId.nullable().optional(),
  discordName: text(120).optional(),
});

export const POST = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  const access = await caseAccess(g.viewer, caseId);
  if (!access.canManage) throw new ApiError("Состав участников ведёт судья, назначенный на обращение, председательствующий или руководство", 403);
  if (!(await caseBrief(caseId))) throw new ApiError("Обращение не найдено", 404);
  const body = await parseBody(req, createBody);

  const link = await discordLink(body);
  let userId = link.userId;
  if (body.userId) {
    const roster: { userId: string }[] = await listRoster(g.viewer);
    if (!roster.some((r) => r.userId === body.userId)) throw new ApiError("Сотрудника нет в составе", 404);
    userId = body.userId;
  }

  const item = await prisma.$transaction(async (tx) =>
    tx.caseParty.create({
      data: {
        caseId,
        role: body.role,
        name: body.name,
        passport: body.passport || "",
        position: body.position || "",
        note: body.note || "",
        userId,
        discordUserId: link.discordUserId,
        discordName: link.discordName,
        sortOrder: await tx.caseParty.count({ where: { caseId } }),
      },
    }),
  );
  await botAudit(g.viewer, {
    action: "SITE_CASE_PARTY_ADDED",
    entity: "case",
    entityId: caseId,
    summary: `Добавлен участник «${item.name}» (${PARTY_ROLE_LABEL[item.role] ?? item.role})`,
    after: { partyId: item.id, role: item.role, hasDiscord: Boolean(item.discordUserId) },
  });
  return NextResponse.json(item, { status: 201 });
});

const patchBody = z.object({
  id: recordId,
  name: text(160).optional(),
  passport: text(40).optional(),
  position: text(160).optional(),
  note: longText(300).optional(),
  role: partyRole.optional(),
  discordUserId: discordId.nullable().optional(),
  discordName: text(120).optional(),
});

export const PATCH = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  const access = await caseAccess(g.viewer, caseId);
  if (!access.canManage) throw new ApiError("Изменять участников может судья по обращению, председательствующий или руководство", 403);
  const body = await parseBody(req, patchBody);

  const discord = body.discordUserId === undefined ? null : await discordLink(body);
  const party = await prisma.caseParty.findFirst({ where: { id: body.id, caseId }, select: { name: true } });
  const result = await prisma.caseParty.updateMany({
    where: { id: body.id, caseId },
    data: {
      name: body.name,
      passport: body.passport,
      position: body.position,
      note: body.note,
      role: body.role,
      ...(discord ? { discordUserId: discord.discordUserId, discordName: discord.discordName } : {}),
    },
  });
  if (!result.count) throw new ApiError("Участник не найден", 404);
  await botAudit(g.viewer, {
    action: "SITE_CASE_PARTY_UPDATED",
    entity: "case",
    entityId: caseId,
    summary: `Изменён участник «${body.name ?? party?.name ?? "—"}»${body.role ? ` (${PARTY_ROLE_LABEL[body.role] ?? body.role})` : ""}`,
    after: { partyId: body.id, role: body.role },
  });
  return NextResponse.json({ ok: true });
});

export const DELETE = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  const access = await caseAccess(g.viewer, caseId);
  if (!access.canManage) throw new ApiError("Удалять участников может судья по обращению, председательствующий или руководство", 403);
  const partyId = recordId.safeParse(new URL(req.url).searchParams.get("partyId"));
  if (!partyId.success) throw new ApiError("Не указан участник", 400);
  const copy = await snapshotRows("site_parties", partyId.data);
  const removed = await prisma.caseParty.deleteMany({ where: { id: partyId.data, caseId } });
  if (removed.count) {
    await botAudit(g.viewer, {
      action: "SITE_CASE_PARTY_REMOVED",
      entity: "case",
      entityId: caseId,
      summary: `Удалён участник${
        (copy?.snapshot[0]?.rows[0] as { name?: string } | undefined)?.name ? `: ${(copy!.snapshot[0]!.rows[0] as { name: string }).name}` : ""
      }`,
      before: { partyId: partyId.data, ...(copy ?? {}) },
    });
  }
  return NextResponse.json({ ok: true });
});
