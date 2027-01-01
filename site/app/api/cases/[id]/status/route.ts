import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { changeCaseStatus } from "@/lib/cases";
import { apiRoute } from "@/lib/api";

async function handlePATCH(req: Request, { params }: { params: { id: string } }) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const body = await req.json().catch(() => ({}));
  if (typeof body.statusId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.statusId) || !/^[0-9a-f-]{36}$/i.test(params.id)) {
    return NextResponse.json({ error: "Некорректный статус" }, { status: 400 });
  }
  const result = await changeCaseStatus(g.viewer, params.id, body.statusId);
  return NextResponse.json(result.body, { status: result.status });
}

export const PATCH = apiRoute(handlePATCH);
