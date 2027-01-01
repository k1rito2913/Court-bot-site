import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute } from "@/lib/api";
import { READABLE_DIRS, readUploadFile } from "@/lib/uploads";

export const dynamic = "force-dynamic";

// Загруженные картинки.
export const GET = apiRoute<{ params: { path: string[] } }>(async (_req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;

  const [dir, name, ...rest] = params.path || [];
  if (!READABLE_DIRS.includes(dir) || !name || rest.length) throw new ApiError("Файл не найден", 404);

  const file = await readUploadFile(dir, name);
  if (!file) throw new ApiError("Файл не найден", 404);

  return new NextResponse(file.body, {
    status: 200,
    headers: {
      "Content-Type": file.type,
      "Content-Length": String(file.body.length),
      "Cache-Control": "private, max-age=3600, must-revalidate",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
    },
  });
});
