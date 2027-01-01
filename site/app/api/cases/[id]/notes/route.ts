import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { caseAccess } from "@/lib/case-access";
import { caseBrief } from "@/lib/cases";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { longText, uuid } from "@/lib/validation";

const DENIED = "Работать с обращением может судья, назначенный на него, судья коллегии, секретарь заседания или руководство";

async function handlePOST(req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.parse(params.id);
  if (!(await caseAccess(g.viewer, caseId)).canWork) throw new ApiError(DENIED, 403);
  if (!(await caseBrief(caseId))) throw new ApiError("Обращение не найдено", 404);
  const body = await parseBody(req, z.object({ body: longText(4000).pipe(z.string().min(1, "Введите текст заметки")) }));
  const item = await prisma.caseNote.create({ data: { caseId, authorId: g.viewer.userId, author: g.viewer.displayName, body: body.body } });
  return NextResponse.json(item, { status: 201 });
}

async function handleDELETE(req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const id = new URL(req.url).searchParams.get("noteId");
  if (!id) return NextResponse.json({ error: "Не указана заметка" }, { status: 400 });
  if (!(await caseAccess(g.viewer, params.id)).canWork) return NextResponse.json({ error: DENIED }, { status: 403 });
  const note = await prisma.caseNote.findFirst({ where: { id, caseId: params.id } });
  if (!note) return NextResponse.json({ error: "Заметка не найдена" }, { status: 404 });
  if (note.authorId !== g.viewer.userId && !g.viewer.canManageCases) return NextResponse.json({ error: "Удалить можно только свою заметку" }, { status: 403 });
  await prisma.caseNote.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

export const POST = apiRoute(handlePOST);
export const DELETE = apiRoute(handleDELETE);
