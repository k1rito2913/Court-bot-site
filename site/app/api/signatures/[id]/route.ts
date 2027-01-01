import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Картинка подписи.
export const GET = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  if (!/^[0-9a-fA-F-]{36}$/.test(params.id)) throw new ApiError("Подпись не найдена", 404);

  const row = await prisma.userSignature.findUnique({
    where: { id: params.id },
    select: { data: true, mimeType: true, hash: true },
  });
  if (!row) throw new ApiError("Подпись не найдена", 404);

  const etag = `"${row.hash.slice(0, 32)}"`;
  if (req.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers: { ETag: etag } });

  const body = Buffer.from(row.data, "base64");
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": row.mimeType,
      "Content-Length": String(body.length),
      ETag: etag,
      "Cache-Control": "private, max-age=3600, must-revalidate",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
