import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { botAudit } from "@/lib/audit";
import { normalizeDocumentStyle, stylesForRole } from "@/lib/document-styles";
import { prisma } from "@/lib/prisma";
import { readTemplateInput } from "@/lib/templates";
import { apiRoute } from "@/lib/api";

// Шаблоны.
async function handleGET() {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const items = await prisma.template.findMany({ orderBy: [{ documentType: "asc" }, { name: "asc" }], include: { _count: { select: { documents: true } } } });
  const allowed = new Set(stylesForRole(g.viewer.legacyRole));
  return NextResponse.json(items.map((t) => ({ ...t, usable: allowed.has(normalizeDocumentStyle(t.style)) })));
}

async function handlePOST(req: Request) {
  const g = await guardApi("templates");
  if (g.response) return g.response;
  const parsed = readTemplateInput(await req.json().catch(() => ({})));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const d = parsed.data;
  const item = await prisma.template.create({
    data: { name: d.name!, description: d.description ?? "", documentType: d.documentType!, style: d.style!, content: d.content!, posX: d.posX ?? null, posY: d.posY ?? null, createdById: g.viewer.userId, updatedById: g.viewer.userId },
  });
  await botAudit(g.viewer, { action: "SITE_TEMPLATE_CREATED", entity: "template", entityId: item.id, summary: `Создан шаблон «${item.name}»` });
  return NextResponse.json(item, { status: 201 });
}

export const GET = apiRoute(handleGET);
export const POST = apiRoute(handlePOST);
