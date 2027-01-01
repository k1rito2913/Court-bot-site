import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { apiRoute } from "@/lib/api";

async function handlePOST(_req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const source = await prisma.bookmark.findUnique({ where: { id: params.id } });
  if (!source || source.userId !== g.viewer.userId) return NextResponse.json({ error: "Закладка не найдена" }, { status: 404 });
  const copy = await prisma.bookmark.create({
    data: { userId: source.userId, templateId: source.templateId, title: `${source.title} (копия)`.slice(0, 160), style: source.style, content: source.content },
  });
  return NextResponse.json(copy, { status: 201 });
}

export const POST = apiRoute(handlePOST);
