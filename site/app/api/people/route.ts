import { NextResponse } from "next/server";
import { z } from "zod";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute, parseBody, parseQuery, withUniqueConflict } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { botPrisma } from "@/lib/bot/runtime";
import { ACTIVE_SERVER } from "@/lib/environments";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { discordId, longText, pageQuery, pageResult, recordId, requiredText, skipTake, text } from "@/lib/validation";
import { snapshotRows } from "@/lib/snapshot";

export const dynamic = "force-dynamic";

// Досье.
const cardSelect = {
  id: true,
  name: true,
  aka: true,
  office: true,
  immune: true,
  note: true,
  passport: true,
  discordUserId: true,
  discordName: true,
  updatedAt: true,
} as const;

const listQuery = pageQuery.extend({ q: text(120).optional() });

type Dossier = {
  id: string | null;
  name: string;
  aka: string;
  office: string;
  immune: boolean;
  note: string;
  passport: string;
  discordUserId: string | null;
  discordName: string;
  cases: { id: string; title: string; status: string; role: string }[];
  warrants: { id: string; number: string; status: string; type: string; subject: string }[];
};

async function handleGET(req: Request) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const query = parseQuery(req, listQuery);
  const q = (query.q ?? "").trim();

  if (!q) {
    const where = {};
    const [items, total] = await prisma.$transaction([
      prisma.person.findMany({ where, select: cardSelect, orderBy: { name: "asc" }, ...skipTake(query) }),
      prisma.person.count({ where }),
    ]);
    return NextResponse.json(pageResult(items, total, query));
  }
  if (q.length < 2) return NextResponse.json(pageResult([], 0, query));

  const limited = rateLimit(req, "lookup", "people");
  if (limited) return limited;

  const like = { contains: q, mode: "insensitive" as const };
  const digits = q.replace(/\D/g, "");
  const [people, participants, warrants] = await Promise.all([
    prisma.person.findMany({
      where: {
        OR: [
          { name: like },
          { aka: like },
          { passport: like },
          ...(digits.length >= 17 ? [{ discordUserId: digits }] : []),
          { discordName: like },
        ],
      },
      select: cardSelect,
      orderBy: { name: "asc" },
      take: query.pageSize,
    }),
    botPrisma().caseParticipant.findMany({
      where: { externalName: like, case: { server: ACTIVE_SERVER } },
      take: 80,
      select: { externalName: true, side: true, case: { select: { id: true, title: true, status: { select: { name: true } } } } },
    }) as Promise<{ externalName: string; side: string; case: { id: string; title: string; status: { name: string } | null } }[]>,
    prisma.warrant.findMany({
      where: { subject: like },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { id: true, number: true, status: true, type: true, subject: true },
    }),
  ]);

  const key = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  const groups = new Map<string, Dossier>();
  for (const card of people) groups.set(key(card.name), { ...card, cases: [], warrants: [] });
  for (const p of participants) {
    const name = p.externalName.trim();
    const group =
      groups.get(key(name)) ??
      ({ id: null, name, aka: "", office: "", immune: false, note: "", passport: "", discordUserId: null, discordName: "", cases: [], warrants: [] } satisfies Dossier);
    group.cases.push({ id: p.case.id, title: p.case.title, status: p.case.status?.name || "", role: p.side });
    groups.set(key(name), group);
  }
  for (const group of groups.values()) group.warrants = warrants.filter((w) => key(w.subject).includes(key(group.name)));
  const items = [...groups.values()];
  return NextResponse.json(pageResult(items, items.length, query));
}

const personFields = {
  name: requiredText(160, "Укажите имя"),
  aka: text(160).optional(),
  office: text(80).optional(),
  immune: z.boolean().optional(),
  note: longText(2000).optional(),
  passport: text(40).optional(),
  discordUserId: discordId.nullable().optional(),
  discordName: text(100).optional(),
  photo: text(500).nullable().optional(),
};

async function handlePOST(req: Request) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const limited = rateLimit(req, "write", "people");
  if (limited) return limited;
  const body = await parseBody(req, z.object(personFields));

  const item = await withUniqueConflict("Карточка на это лицо уже заведена", () =>
    prisma.person.create({
      data: {
        name: body.name,
        aka: body.aka || "",
        office: body.office || "",
        immune: Boolean(body.immune) || Boolean(body.office),
        note: body.note || "",
        passport: body.passport || "",
        discordUserId: body.discordUserId ?? null,
        discordName: body.discordName || "",
        photo: body.photo || null,
      },
      select: cardSelect,
    }),
  );
  await botAudit(g.viewer, {
    action: "SITE_PERSON_CREATED",
    entity: "person",
    entityId: item.id,
    summary: `Заведена карточка досье: ${item.name}`,
    after: { name: item.name, aka: item.aka, office: item.office, immune: item.immune, hasPassport: Boolean(item.passport), discordUserId: item.discordUserId },
  });
  return NextResponse.json(item, { status: 201 });
}

async function handlePATCH(req: Request) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const limited = rateLimit(req, "write", "people");
  if (limited) return limited;
  const body = await parseBody(req, z.object({ ...personFields, id: recordId, name: text(160).optional() }));

  const before = await prisma.person.findUnique({ where: { id: body.id }, select: cardSelect });
  if (!before) throw new ApiError("Карточка не найдена", 404);
  const item = await withUniqueConflict("Карточка с таким именем уже есть", () =>
    prisma.person.update({
      where: { id: body.id },
      data: {
        name: body.name,
        aka: body.aka,
        office: body.office,
        immune: body.immune,
        note: body.note,
        passport: body.passport,
        ...(body.discordUserId === undefined ? {} : { discordUserId: body.discordUserId }),
        discordName: body.discordName,
      },
      select: cardSelect,
    }),
  );
  await botAudit(g.viewer, {
    action: "SITE_PERSON_UPDATED",
    entity: "person",
    entityId: item.id,
    summary: `Изменена карточка досье: ${item.name}`,
    before: { name: before.name, office: before.office, immune: before.immune, discordUserId: before.discordUserId },
    after: { name: item.name, office: item.office, immune: item.immune, discordUserId: item.discordUserId },
  });
  return NextResponse.json(item);
}

// Удаление из досье.
async function handleDELETE(req: Request) {
  const g = await guardApi("cases");
  if (g.response) return g.response;
  const limited = rateLimit(req, "write", "people");
  if (limited) return limited;
  const id = recordId.safeParse(new URL(req.url).searchParams.get("id"));
  if (!id.success) throw new ApiError("Не указана карточка", 400);
  const copy = await snapshotRows("site_persons", id.data);
  const removed = await prisma.person.deleteMany({ where: { id: id.data } });
  if (!removed.count) throw new ApiError("Карточка не найдена", 404);
  const name = (copy?.snapshot[0]?.rows[0] as { name?: string } | undefined)?.name;
  await botAudit(g.viewer, { action: "SITE_PERSON_DELETED", entity: "person", entityId: id.data, summary: `Удалена карточка из «Досье»${name ? `: ${name}` : ""}`, before: copy });
  return NextResponse.json({ ok: true });
}

export const GET = apiRoute(handleGET);
export const POST = apiRoute(handlePOST);
export const PATCH = apiRoute(handlePATCH);
export const DELETE = apiRoute(handleDELETE);
