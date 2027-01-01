import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { readBookmarkInput } from "@/lib/bookmarks";
import { prisma } from "@/lib/prisma";
import { apiRoute } from "@/lib/api";

async function handleGET(req: Request) {
  const g = await guardApi("judge");
  if (g.response) return g.response;

  const templateId = new URL(req.url).searchParams.get("templateId");
  const items = await prisma.bookmark.findMany({
    where: { userId: g.viewer.userId, ...(templateId ? { templateId } : {}) },
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true, content: true, templateId: true, createdAt: true, updatedAt: true },
  });

  return NextResponse.json(
    items.map((item) => {
      let documentCode = "";

      try {
        const content = JSON.parse(item.content || "{}");
        documentCode = typeof content.documentCode === "string" ? content.documentCode.trim() : "";
      } catch {
        documentCode = "";
      }

      return {
        id: item.id,
        title: item.title,
        documentCode,
        templateId: item.templateId,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      };
    }),
  );
}



async function handlePOST(req: Request) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const body = await req.json().catch(() => ({}));
  const parsed = readBookmarkInput(body);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  if (!parsed.data.content) return NextResponse.json({ error: "Нет содержимого закладки" }, { status: 400 });
  const templateId = typeof body.templateId === "string" && body.templateId ? body.templateId : null;
  const template = templateId ? await prisma.template.findUnique({ where: { id: templateId }, select: { id: true, style: true } }) : null;
  if (templateId && !template) return NextResponse.json({ error: "Шаблон не найден" }, { status: 404 });
  const item = await prisma.bookmark.create({
    data: { userId: g.viewer.userId, templateId, title: parsed.data.title || "Закладка", content: parsed.data.content, style: template?.style || parsed.data.style || "SUPREME" },
  });
  return NextResponse.json(item, { status: 201 });
}

export const GET = apiRoute(handleGET);
export const POST = apiRoute(handlePOST);
