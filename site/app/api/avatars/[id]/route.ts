import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute } from "@/lib/api";
import { avatarFor, isAvatarId } from "@/lib/avatars";

export const dynamic = "force-dynamic";

// Аватар.
export const GET = apiRoute<{ params: { id: string } }>(async (_req, { params }) => {
  const g = await guardApi("user");
  if (g.response) return g.response;
  if (!isAvatarId(params.id)) throw new ApiError("Некорректный Discord ID", 400);
  if (params.id !== g.viewer.discordUserId && !g.viewer.isJudge) throw new ApiError("Раздел доступен только составу суда", 403);
  const url = await avatarFor(params.id);
  const response = NextResponse.redirect(url, 302);
  response.headers.set("Cache-Control", "private, max-age=3600");
  return response;
});
