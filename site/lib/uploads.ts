import path from "path";
import { NextResponse } from "next/server";
import { guardApi, type Viewer } from "@/lib/access";
import { listRoster } from "@/lib/cases";
import { prisma } from "@/lib/prisma";
import { checkImageUpload } from "@/lib/image-upload";

const MAX_FILE_SIZE = 2 * 1024 * 1024;
export type Kind = "seal";
const SEAL_DIR = "honorable-seals";
const LEGACY_SIGNATURE_DIR = "signatures";
export const READABLE_DIRS = [SEAL_DIR, LEGACY_SIGNATURE_DIR];

const MIME_BY_EXT: Record<string, string> = { ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp" };
export const mimeByName = (name: string) => MIME_BY_EXT[path.extname(name).toLowerCase()] ?? "image/jpeg";

async function resolveTarget(kind: Kind, requested: string | null): Promise<{ me: Viewer; userId: string } | { response: NextResponse }> {
  const g = await guardApi("judge");
  if (g.response) return { response: g.response };
  const me = g.viewer;
  const userId = requested || me.userId;
  if (userId !== me.userId) {
    if (!me.canManageHonorable) return { response: NextResponse.json({ error: "Менять чужую печать могут лидер или заместитель лидера" }, { status: 403 }) };
    const roster: { userId: string }[] = await listRoster(me);
    if (!roster.some((r) => r.userId === userId)) return { response: NextResponse.json({ error: "Сотрудника нет в составе" }, { status: 404 }) };
    const target = await prisma.profile.findUnique({ where: { userId }, select: { honorable: true } });
    if (!target?.honorable) return { response: NextResponse.json({ error: "Сотрудник не Достопочтенный" }, { status: 409 }) };
  } else if (kind === "seal" && !me.profile.honorable) {
    return { response: NextResponse.json({ error: "Персональная печать доступна только Достопочтенным" }, { status: 403 }) };
  }
  return { me, userId };
}

export async function readUploadFile(kind: string, name: string) {
  if (!READABLE_DIRS.includes(kind) || !/^[A-Za-z0-9._-]+$/.test(name)) return null;
  const row = await prisma.uploadedImage.findUnique({ where: { dir_name: { dir: kind, name } }, select: { bytes: true, mimeType: true } });
  return row ? { body: Buffer.from(row.bytes), type: row.mimeType } : null;
}

export async function uploadImage(kind: Kind, req: Request) {
  const form = await req.formData();
  const target = await resolveTarget(kind, form.get("userId") ? String(form.get("userId")) : null);
  if ("response" in target) return target.response;
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Выберите файл" }, { status: 400 });

  if (file.size > MAX_FILE_SIZE) return NextResponse.json({ error: "Размер файла не должен превышать 2 МБ" }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const checked = checkImageUpload(file, bytes);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const filename = `${target.userId}-${Date.now()}.${checked.ext}`;
  const url = `/api/uploads/${SEAL_DIR}/${filename}`;
  await prisma.$transaction([
    prisma.uploadedImage.create({ data: { dir: SEAL_DIR, name: filename, userId: target.userId, mimeType: checked.mime, bytes } }),
    prisma.profile.update({ where: { userId: target.userId }, data: { honorableSeal: url } }),
  ]);
  return NextResponse.json({ ok: true, honorableSeal: url });
}

export async function removeImage(kind: Kind, req: Request) {
  const params = new URL(req.url).searchParams;
  const target = await resolveTarget(kind, params.get("userId"));
  if ("response" in target) return target.response;

  await prisma.profile.upsert({ where: { userId: target.userId }, update: { honorableSeal: null }, create: { userId: target.userId } });
  return NextResponse.json({ ok: true });
}
