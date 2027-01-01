import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { ensureRendered } from "@/lib/render/store";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const limited = rateLimit(req, "render", `warrant:${g.viewer.userId}`);
  if (limited) return limited;
  const warrant = await prisma.warrant.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!warrant) throw new ApiError("Ордер не найден", 404);
  return NextResponse.json({ render: await ensureRendered("warrant", warrant.id) });
});
