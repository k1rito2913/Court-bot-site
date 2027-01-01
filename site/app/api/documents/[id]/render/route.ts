import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute } from "@/lib/api";
import { canRead } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { ensureRendered } from "@/lib/render/store";
import { recordId } from "@/lib/validation";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const limited = rateLimit(req, "render", `document:${g.viewer.userId}`);
  if (limited) return limited;
  if (!recordId.safeParse(params.id).success) throw new ApiError("Документ не найден", 404);
  const doc = await prisma.document.findUnique({ where: { id: params.id } });
  if (!doc || !canRead(g.viewer, doc)) throw new ApiError("Документ не найден", 404);
  return NextResponse.json({ render: await ensureRendered("document", doc.id) });
});
