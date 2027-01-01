import { prisma } from "@/lib/prisma";
import { enqueueFeed } from "./feed";
import { imageId, shortCode as newShortCode } from "./ids";
import { shootPages } from "./browser";
import { renderToken, type RenderKind } from "./token";

// Рендер и хранение листов.
export type RenderedPage = { id: string; page: number; width: number; height: number };
export type RenderState = { version: number; shortCode: string; images: RenderedPage[] };

const TABLE: Record<RenderKind, string> = { document: '"site"."Document"', warrant: '"site"."Warrant"' };

type EntityRow = { version: number; shortCode: string | null; userName: string; userDiscordId: string | null };

async function entity(kind: RenderKind, id: string): Promise<EntityRow | null> {
  const rows =
    kind === "document"
      ? await prisma.$queryRaw<EntityRow[]>`
          SELECT d."version", d."shortCode", d."ownerName" AS "userName", u."discord_user_id" AS "userDiscordId"
            FROM "site"."Document" d LEFT JOIN "users"."users" u ON u."id"::text = d."ownerId"
           WHERE d."id" = ${id}`
      : await prisma.$queryRaw<EntityRow[]>`
          SELECT w."version", w."shortCode", w."issuedBy" AS "userName", u."discord_user_id" AS "userDiscordId"
            FROM "site"."Warrant" w LEFT JOIN "users"."users" u ON u."id"::text = w."issuedById"
           WHERE w."id" = ${id}`;
  return rows[0] ?? null;
}

async function ensureShortCode(kind: RenderKind, id: string, current: string | null): Promise<string> {
  if (current) return current;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const code = newShortCode();
    try {
      const updated = await prisma.$executeRawUnsafe(`UPDATE ${TABLE[kind]} SET "shortCode" = $2 WHERE "id" = $1 AND "shortCode" IS NULL`, id, code);
      if (updated) return code;
      const again = await entity(kind, id);
      if (again?.shortCode) return again.shortCode;
    } catch {
      // Код занят, берём другой.
    }
  }
  throw new Error("Не удалось выдать короткий код документа");
}

export async function renderedImages(kind: RenderKind, id: string): Promise<RenderState | null> {
  const row = await entity(kind, id);
  if (!row) return null;
  const images = await prisma.$queryRaw<(RenderedPage & { version: number })[]>`
    SELECT "id", "page", "width", "height", "version" FROM "site"."RenderedImage"
     WHERE "entityType" = ${kind} AND "entityId" = ${id}
       AND "version" = (SELECT MAX("version") FROM "site"."RenderedImage" WHERE "entityType" = ${kind} AND "entityId" = ${id})
     ORDER BY "page"`;
  if (!images.length) return null;
  return {
    version: images[0]!.version,
    shortCode: row.shortCode ?? "",
    images: images.map((image) => ({ id: image.id, page: image.page, width: image.width, height: image.height })),
  };
}

async function renderOnce(kind: RenderKind, id: string): Promise<RenderState | null> {
  const before = await entity(kind, id);
  if (!before) return null;
  const code = await ensureShortCode(kind, id, before.shortCode);
  const shots = await shootPages(`/render/${kind}/${encodeURIComponent(id)}?t=${encodeURIComponent(renderToken(kind, id))}`);

  const images = shots.map((shot, index) => ({ id: imageId(), page: index + 1, ...shot }));
  const stored = await prisma.$transaction(async (tx) => {
    const now = kind === "document"
      ? await tx.$queryRaw<{ version: number }[]>`SELECT "version" FROM "site"."Document" WHERE "id" = ${id} FOR UPDATE`
      : await tx.$queryRaw<{ version: number }[]>`SELECT "version" FROM "site"."Warrant" WHERE "id" = ${id} FOR UPDATE`;
    if (!now[0] || now[0].version !== before.version) return false;
    await tx.$executeRaw`
      DELETE FROM "site"."RenderedImage" i
       WHERE i."entityType" = ${kind} AND i."entityId" = ${id}
         AND NOT EXISTS (
           SELECT 1 FROM "site"."RenderFeed" f
            WHERE f."status" IN ('PENDING', 'SENDING') AND i."id" = ANY(f."imageIds"))`;
    for (const image of images) {
      await tx.$executeRaw`
        INSERT INTO "site"."RenderedImage" ("id", "entityType", "entityId", "version", "page", "width", "height", "bytes")
        VALUES (${image.id}, ${kind}, ${id}, ${before.version}, ${image.page}, ${image.width}, ${image.height}, ${image.bytes})`;
    }
    return true;
  });
  if (!stored) return null;

  await enqueueFeed({
    kind,
    entityId: id,
    version: before.version,
    shortCode: code,
    imageIds: images.map((image) => image.id),
    userName: before.userName,
    userDiscordId: before.userDiscordId,
  }).catch((error: unknown) => console.error("[site] Очередь Discord:", error instanceof Error ? error.message : error));

  return {
    version: before.version,
    shortCode: code,
    images: images.map(({ id: imageName, page, width, height }) => ({ id: imageName, page, width, height })),
  };
}

type Running = { again: boolean; done: Promise<RenderState | null> };
const running: Map<string, Running> = ((globalThis as Record<string, unknown>).__courtRenderRunning ??= new Map()) as Map<string, Running>;

// Рендер документа.
export function renderEntity(kind: RenderKind, id: string): Promise<RenderState | null> {
  const key = `${kind}:${id}`;
  const busy = running.get(key);
  if (busy) {
    busy.again = true;
    return busy.done;
  }
  const entry: Running = { again: false, done: Promise.resolve(null) };
  entry.done = (async () => {
    let result: RenderState | null = null;
    do {
      entry.again = false;
      result = (await renderOnce(kind, id)) ?? result;
    } while (entry.again);
    return result ?? renderedImages(kind, id);
  })().finally(() => running.delete(key));
  running.set(key, entry);
  return entry.done;
}

export async function ensureRendered(kind: RenderKind, id: string): Promise<RenderState | null> {
  const [row, have] = await Promise.all([entity(kind, id), renderedImages(kind, id)]);
  if (!row) return null;
  if (have && have.version === row.version) return have;
  return renderEntity(kind, id);
}
