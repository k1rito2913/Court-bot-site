import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Prisma } from "@court/db";
import { z } from "zod";
import { hearingPlaceLabel } from "@court/core";
import type { AppContext } from "../context";

const querySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

// Публичный календарь.
export function registerPublicCalendarRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get("/calendar", async (request, reply) => {
    if (request.hostname.startsWith("calendar.")) return reply.redirect("/", 301);
    const target = ctx.env.CALENDAR_PUBLIC_URL?.replace(/\/+$/, "");
    if (!target) return reply.callNotFound();
    return reply.redirect(`${target}/`, 301);
  });

  const cache = new Map<string, { at: number; body: CalendarBody }>();
  const CACHE_MS = 30_000;

  app.get("/api/public/calendar", async (request) => {
    const query = querySchema.parse(request.query);
    const { from, to } = calendarWindow(query);

    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to) {
      return { generatedAt: new Date().toISOString(), items: [] };
    }

    const key = `${from.toISOString()}|${to.toISOString()}|${query.limit}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.body;

    const base = { archivedAt: null, listedAsCase: true, server: { deletedAt: null, isActive: true } } as const;

    const select = {
      id: true,
      title: true,
      url: true,
      hearingAt: true,
      hearingPlace: true,
      hearingIsOpen: true,
      status: { select: { id: true, name: true, color: true, isTerminal: true } },
      serverId: true,
      parserConfig: { select: { name: true, displayName: true } },
      assignments: {
        where: { activeFlag: true, role: "JUDGE" },
        orderBy: { assignedAt: "asc" },
        select: {
          member: {
            select: {
              displayName: true,
              user: { select: { username: true, globalName: true } },
            },
          },
        },
      },
      participants: {
        where: { side: { in: ["PLAINTIFF", "PROSECUTOR", "DEFENDANT"] } },
        orderBy: { createdAt: "asc" },
        select: { externalName: true, side: true },
      },
    } satisfies Prisma.CaseSelect;

    const [current, history] = await Promise.all([
      ctx.prisma.case.findMany({
        where: { ...base, hearingAt: { gte: from, lt: to } },
        orderBy: { hearingAt: "asc" },
        take: query.limit,
        select,
      }),
      ctx.prisma.$queryRaw<HistoryRow[]>`
        SELECT "id"::text AS "id", "case_id"::text AS "caseId", "type", "payload"
          FROM "case_events"
         WHERE "type" IN ('HEARING_POSTPONED', 'HEARING_CANCELLED')
           AND "payload"->>'previousHearingAt' >= ${from.toISOString()}
           AND "payload"->>'previousHearingAt' < ${to.toISOString()}
         ORDER BY "created_at" DESC
         LIMIT ${query.limit * 2}`,
    ]);

    const knownCases = new Map(current.map((item) => [item.id, item]));
    const missing = [...new Set(history.map((row) => row.caseId))].filter((id) => !knownCases.has(id));
    if (missing.length) {
      const rows = await ctx.prisma.case.findMany({ where: { ...base, id: { in: missing } }, select });
      for (const row of rows) knownCases.set(row.id, row);
    }

    type CaseRow = (typeof current)[number];
    const toItem = (item: CaseRow, id: string, hearingAt: string, place: string | null, status: HearingStatusValue) => ({
      id,
      caseTitle: item.title,
      caseUrl: item.url,
      caseNumber: extractCaseNumber(item.title),
      court: item.parserConfig ? (item.parserConfig.displayName ?? item.parserConfig.name) : "Суд",
      courtId: publicKey("court", item.serverId),
      hearingAt,
      place: place ? (hearingPlaceLabel(place) ?? place) : null,
      judge: item.assignments[0]
        ? item.assignments[0].member.displayName ??
          item.assignments[0].member.user.globalName ??
          item.assignments[0].member.user.username
        : null,
      status,
      caseStatus: item.status
        ? { id: publicKey("status", item.status.id), name: item.status.name, color: item.status.color, isTerminal: item.status.isTerminal }
        : null,
      hearingIsOpen: item.hearingIsOpen,
      participants: item.hearingIsOpen
        ? item.participants.map((participant) => ({ name: participant.externalName, side: participant.side }))
        : [],
    });

    const items = current.map((item) =>
      toItem(item, publicKey("case", item.id), item.hearingAt!.toISOString(), item.hearingPlace, deriveHearingStatus(item.hearingAt!, item.status?.name ?? null)),
    );

    const taken = new Set(items.map((item, index) => `${current[index]!.id}|${item.hearingAt}`));
    for (const row of history) {
      const item = knownCases.get(row.caseId);
      const payload = row.payload && typeof row.payload === "object" ? (row.payload as Record<string, unknown>) : {};
      const at = typeof payload.previousHearingAt === "string" ? payload.previousHearingAt : null;
      if (!item || !at) continue;
      const slot = `${item.id}|${at}`;
      if (taken.has(slot)) continue;
      taken.add(slot);
      const cancelled = row.type === "HEARING_CANCELLED";
      const place =
        typeof payload.previousHearingPlace === "string"
          ? payload.previousHearingPlace
          :
            !cancelled && typeof payload.hearingPlace === "string"
            ? payload.hearingPlace
            : null;
      items.push(toItem(item, publicKey("hearing", row.id), at, place, cancelled ? "cancelled" : "postponed"));
    }

    items.sort((a, b) => a.hearingAt.localeCompare(b.hearingAt));
    items.splice(query.limit);

    const body: CalendarBody = { generatedAt: new Date().toISOString(), items };
    if (cache.size > 200) cache.clear();
    cache.set(key, { at: Date.now(), body });
    return body;
  });
}

const DAY_MS = 86_400_000;

// Границы календаря.
export function calendarWindow(query: { from?: string; to?: string }, now = Date.now()): { from: Date; to: Date } {
  const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
  return {
    from: query.from ? new Date(query.from) : new Date(dayStart - 180 * DAY_MS),
    to: query.to ? new Date(query.to) : new Date(dayStart + 366 * DAY_MS),
  };
}

type CalendarBody = { generatedAt: string; items: unknown[] };
type HearingStatusValue = "scheduled" | "postponed" | "next" | "completed" | "cancelled";
type HistoryRow = { id: string; caseId: string; type: string; payload: unknown };

function publicKey(kind: string, id: string): string {
  return createHash("sha256").update(`${kind}:${id}`).digest("hex").slice(0, 16);
}

// Номер дела из названия.
export function extractCaseNumber(title: string): string {
  const marked = title.match(/(?:^|[\s(«"])(?:№|#)\s*([A-ZА-ЯЁ0-9][A-ZА-ЯЁ0-9-]*\/\d{4})/i);
  if (marked?.[1]) return `№ ${marked[1]}`;
  const match = title.match(/(?:дело|исковое заявление|заявление)\s*(?:№|N|#)?\s*([A-ZА-ЯЁ0-9-]+\/\d{4})/i);
  return match?.[1] ? `№ ${match[1]}` : title;
}

function deriveHearingStatus(hearingAt: Date, caseStatus: string | null): HearingStatusValue {
  const text = caseStatus?.toLowerCase() ?? "";
  if (text.includes("отлож")) return "postponed";
  if (text.includes("следующ")) return "next";
  if (hearingAt.getTime() < Date.now() && (text.includes("рассмотр") || text.includes("отклон") || text.includes("заверш"))) return "completed";
  return "scheduled";
}
