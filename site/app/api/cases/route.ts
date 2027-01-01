import { NextResponse } from "next/server";
import { z } from "zod";
import { guardApi } from "@/lib/access";
import { apiRoute, parseQuery } from "@/lib/api";
import { botCore } from "@/lib/bot/runtime";
import { hearingRules, listCases, listStatusFilters } from "@/lib/cases";
import { oneOf, optionalFilter, pageQuery, skipTake, text, uuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

const listQuery = pageQuery.extend({
  scope: oneOf(["mine", "all"] as const, "mine"),
  q: text(120).optional(),
  statusId: optionalFilter(uuid),
  hearings: optionalFilter(z.enum(["0", "1"])),
});

// Обращения.
export const GET = apiRoute(async (req) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const query = parseQuery(req, listQuery);
  const { skip, take } = skipTake(query);

  const [page, statuses] = await Promise.all([
    listCases(g.viewer, { scope: query.scope, q: query.q, statusId: query.statusId, hearings: query.hearings === "1", skip, take }),
    listStatusFilters(),
  ]);
  return NextResponse.json({
    cases: page.cases,
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
    hasMore: query.page * query.pageSize < page.total,
    statuses,
    timezone: g.viewer.serverTimezone,
    places: botCore().HEARING_PLACES,
    hearingRules: hearingRules(),
  });
});

export const POST = apiRoute(async () =>
  NextResponse.json({ error: "Обращения поступают с форума через парсер бота и заводятся в панели управления." }, { status: 405 }),
);
