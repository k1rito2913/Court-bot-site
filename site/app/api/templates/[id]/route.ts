import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { botAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { readTemplateInput } from "@/lib/templates";
import { apiRoute } from "@/lib/api";
import { snapshotRows } from "@/lib/snapshot";
import { numberOrId } from "@/lib/validation";

async function handleGET(_req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const item = await prisma.template.findUnique({ where: numberOrId(params.id) });
  return item ? NextResponse.json(item) : NextResponse.json({ error: "Шаблон не найден" }, { status: 404 });
}

async function handlePATCH(req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("templates");
  if (g.response) return g.response;
  const existing = await prisma.template.findUnique({ where: { id: params.id } });
  if (!existing) return NextResponse.json({ error: "Шаблон не найден" }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const parsed = readTemplateInput(body, true);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  if (parsed.data.content !== undefined) parsed.data.content = keepTemplateFields(existing.content, parsed.data.content);
  const item = await prisma.template.update({ where: { id: params.id }, data: { ...parsed.data, updatedById: g.viewer.userId } });
  const onlyMoved = Object.keys(parsed.data).every((k) => k === "posX" || k === "posY");
  if (!onlyMoved) await botAudit(g.viewer, { action: "SITE_TEMPLATE_UPDATED", entity: "template", entityId: item.id, summary: `Изменён шаблон «${item.name}»` });
  return NextResponse.json(item);
}

async function handleDELETE(_req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("templates");
  if (g.response) return g.response;
  const existing = await prisma.template.findUnique({ where: { id: params.id } });
  if (!existing) return NextResponse.json({ error: "Шаблон не найден" }, { status: 404 });
  const copy = await snapshotRows("site_templates", params.id);
  await prisma.template.delete({ where: { id: params.id } });
  await botAudit(g.viewer, { action: "SITE_TEMPLATE_DELETED", entity: "template", entityId: params.id, summary: `Удалён шаблон «${existing.name}»`, before: copy });
  return NextResponse.json({ ok: true });
}

function keepTemplateFields(previous: string, next: string): string {
  try {
    const before: unknown = JSON.parse(previous);
    const after: unknown = JSON.parse(next);
    const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
    if (isObject(before) && isObject(after)) return JSON.stringify({ ...before, ...after });
  } catch {
    // Не JSON, сохраняем как есть.
  }
  return next;
}

export const GET = apiRoute(handleGET);
export const PATCH = apiRoute(handlePATCH);
export const DELETE = apiRoute(handleDELETE);
