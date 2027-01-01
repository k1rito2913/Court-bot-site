import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute } from "@/lib/api";
import { canRead } from "@/lib/documents";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const DOWNLOAD_WIDTH = 1400;
const DOWNLOAD_HEIGHT = 2000;

// Лист в JPEG.
export const GET = apiRoute<{ params: { name: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const name = params.name.replace(/\.jpe?g$/i, "");
  if (!/^[0-9A-Za-z]{32}$/.test(name)) throw new ApiError("Картинка не найдена", 404);

  const rows = await prisma.$queryRaw<{ entityType: string; entityId: string; version: number; page: number; bytes: Buffer }[]>`
    SELECT "entityType", "entityId", "version", "page", "bytes" FROM "site"."RenderedImage" WHERE "id" = ${name}`;
  const image = rows[0];
  if (!image) throw new ApiError("Картинка не найдена", 404);

  let shortCode: string | null = null;
  if (image.entityType === "document") {
    const doc = await prisma.document.findUnique({ where: { id: image.entityId } });
    if (!doc || !canRead(g.viewer, doc)) throw new ApiError("Картинка не найдена", 404);
    shortCode = (await prisma.$queryRaw<{ shortCode: string | null }[]>`SELECT "shortCode" FROM "site"."Document" WHERE "id" = ${doc.id}`)[0]?.shortCode ?? null;
  } else {
    shortCode = (await prisma.$queryRaw<{ shortCode: string | null }[]>`SELECT "shortCode" FROM "site"."Warrant" WHERE "id" = ${image.entityId}`)[0]?.shortCode ?? null;
  }

  const headers: Record<string, string> = {
    "Content-Type": "image/jpeg",
    "Cache-Control": "private, max-age=31536000, immutable",
  };
  if (new URL(req.url).searchParams.get("download")) {
    const total = (
      await prisma.$queryRaw<{ n: bigint }[]>`
        SELECT COUNT(*) AS "n" FROM "site"."RenderedImage"
         WHERE "entityType" = ${image.entityType} AND "entityId" = ${image.entityId} AND "version" = ${image.version}`
    )[0]?.n;
    const file = `document-${shortCode ?? name.slice(0, 6).toUpperCase()}${Number(total) > 1 ? `-${image.page}` : ""}.jpeg`;
    headers["Content-Disposition"] = `attachment; filename="${file}"`;
    const sharp = (await import("sharp")).default;
    const resized = await sharp(image.bytes)
      .resize(DOWNLOAD_WIDTH, DOWNLOAD_HEIGHT, { fit: "fill" })
      .jpeg({ quality: 92, mozjpeg: true })
      .toBuffer();
    return new NextResponse(new Uint8Array(resized), { headers });
  } else {
    headers["Content-Disposition"] = `inline; filename="${name}.jpeg"`;
  }
  return new NextResponse(new Uint8Array(image.bytes), { headers });
});
