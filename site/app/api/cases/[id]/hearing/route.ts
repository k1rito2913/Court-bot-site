import { NextResponse } from "next/server";
import { z } from "zod";
import { guardApi } from "@/lib/access";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { updateCaseHearing } from "@/lib/cases";
import { COURT_TIMEZONE, zonedLocalToUtc } from "@/lib/timezone";
import { localDateTime, uuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

const hearingBody = z.object({
  local: localDateTime,
  place: z.string().max(60).nullable().optional(),
  isOpen: z.boolean().optional(),
});

// Назначение заседания.
export const PUT = apiRoute<{ params: { id: string } }>(async (req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.safeParse(params.id);
  if (!caseId.success) throw new ApiError("Обращение не найдено", 404);
  const body = await parseBody(req, hearingBody);

  const when = zonedLocalToUtc(body.local, COURT_TIMEZONE);
  if (!when) throw new ApiError("Укажите дату и время заседания", 400);
  const result = await updateCaseHearing(g.viewer, caseId.data, when, body.place ?? null, body.isOpen);
  return NextResponse.json(result.body, { status: result.status });
});

export const DELETE = apiRoute<{ params: { id: string } }>(async (_req, { params }) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const caseId = uuid.safeParse(params.id);
  if (!caseId.success) throw new ApiError("Обращение не найдено", 404);
  const result = await updateCaseHearing(g.viewer, caseId.data, null);
  return NextResponse.json(result.body, { status: result.status });
});
