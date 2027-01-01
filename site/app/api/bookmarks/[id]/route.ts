import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { readBookmarkInput } from "@/lib/bookmarks";
import { prisma } from "@/lib/prisma";
import { apiRoute } from "@/lib/api";

const notFound = () => NextResponse.json({ error: "Закладка не найдена" }, { status: 404 });

async function own(id: string, userId: string) {
  const item = await prisma.bookmark.findUnique({ where: { id }, include: { template: { select: { id: true, seq: true, name: true } } } });
  return item && item.userId === userId ? item : null;
}

async function handleGET(_req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const item = await own(params.id, g.viewer.userId);
  if (!item) return notFound();
  const link = await prisma.$queryRaw<{ documentId: string | null }[]>`SELECT "documentId" FROM "site"."Bookmark" WHERE "id" = ${item.id}`;
  return NextResponse.json({ ...item, documentId: link[0]?.documentId ?? null });
}

async function handlePATCH(req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  if (!(await own(params.id, g.viewer.userId))) return notFound();
  const parsed = readBookmarkInput(await req.json().catch(() => ({})));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { style: _ignoredStyle, ...data } = parsed.data;
  const item = await prisma.bookmark.update({ where: { id: params.id }, data, select: { id: true, title: true, updatedAt: true } });
  return NextResponse.json(item);
}

async function handleDELETE(_req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  if (!(await own(params.id, g.viewer.userId))) return notFound();
  await prisma.bookmark.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}

export const GET = apiRoute(handleGET);
export const PATCH = apiRoute(handlePATCH);
export const DELETE = apiRoute(handleDELETE);
