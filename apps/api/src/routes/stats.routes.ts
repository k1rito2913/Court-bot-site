import { createHash } from "node:crypto";
import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError, NotFoundError } from "@court/shared";
import { periodBounds, type PublishedReport, type StatsSnapshot } from "@court/core";
import { toJson } from "@court/db";
import type { AppContext } from "../context";
import { SCOPES, type Guards } from "../middleware/rbac";
import { captureRows } from "../snapshots";
import { audit } from "../audit";

const periodQuery = z.object({ period: z.enum(["week", "month"]).default("week") });
const publishBody = z.object({
  period: z.enum(["week", "month"]).default("month"),
  title: z.string().trim().max(120).optional(),
  showJudgeCases: z.boolean().default(false),
});

const reportEditBody = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  showJudgeCases: z.boolean().optional(),
  refresh: z.boolean().optional(),
});

// Статистика.
export function registerStatsRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const view = { preHandler: guards.requireServerAccess(SCOPES.casesView) };
  const publish = { preHandler: guards.requireServerAccess(SCOPES.reportsPublish) };

  app.get("/api/servers/:serverId/stats", view, async (request) => {
    const { period } = periodQuery.parse(request.query);
    const { from, to } = periodBounds(period, new Date());

    return collect(ctx, request.serverId!, from, to);
  });

  // Обращения, по которым была работа за период.
  app.get("/api/servers/:serverId/stats/cases", view, async (request) => {
    const { period } = periodQuery.parse(request.query);
    const { from, to } = periodBounds(period, new Date());
    const rows = await ctx.prisma.case.findMany({
      where: {
        serverId: request.serverId!,
        listedAsCase: true,
        OR: [{ lastActivityAt: { gte: from, lte: to } }, { statusChangedAt: { gte: from, lte: to } }],
      },
      orderBy: { lastActivityAt: { sort: "desc", nulls: "last" } },
      take: 200,
      select: {
        id: true,
        title: true,
        lastActivityAt: true,
        status: { select: { name: true, color: true, stage: true } },
        assignments: {
          where: { activeFlag: true },
          orderBy: { assignedAt: "asc" },
          select: { member: { select: { displayName: true, user: { select: { username: true } } } } },
        },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      lastActivityAt: row.lastActivityAt,
      status: row.status,
      judges: [...new Set(row.assignments.map((a) => a.member.displayName ?? a.member.user.username))],
    }));
  });

  app.get("/api/servers/:serverId/reports", view, async (request) => {
    const rows = await ctx.prisma.$queryRaw<
      { id: string; slug: string; title: string; publishedAt: Date; periodFrom: Date; periodTo: Date; unpublishedAt: Date | null; showJudgeCases: boolean }[]
    >`SELECT "id", "slug", "title", "published_at" AS "publishedAt", "period_from" AS "periodFrom", "period_to" AS "periodTo",
             "unpublished_at" AS "unpublishedAt", COALESCE(("payload"->>'showJudgeCases')::boolean, false) AS "showJudgeCases"
        FROM "stats_reports" WHERE "server_id" = ${request.serverId!}::uuid
       ORDER BY "published_at" DESC LIMIT 50`;

    return rows;
  });

  app.post("/api/servers/:serverId/reports", publish, async (request, reply) => {
    const body = publishBody.parse(request.body);
    const serverId = request.serverId!;
    const { from, to } = periodBounds(body.period, new Date());

    const [snapshot, cases] = await Promise.all([
      collect(ctx, serverId, from, to),
      resolvedCases(ctx, serverId, from, to),
    ]);

    const title =
      body.title = "Отчёт о работе";

    const payload: PublishedReport = {
      ...snapshot,
      judges: snapshot.judges.map((judge) =>
        body.showJudgeCases ? judge : { ...judge, decidedCases: [], openCases: [] },
      ),
      title,
      publishedAt: new Date().toISOString(),
      showJudgeCases: body.showJudgeCases,
      cases,
    };

    const report = await ctx.prisma.statsReport.create({
      data: {
        serverId,
        slug: randomBytes(9).toString("base64url"),
        title,
        periodFrom: from,
        periodTo: to,
        payload: toJson(payload),
        publishedById: request.currentUser!.userId,
      },
      select: { id: true, slug: true },
    });

    await audit(ctx, request, {
      serverId,
      action: "REPORT_PUBLISHED",
      entity: "stats_report",
      entityId: report.id,
      summary: `Опубликован отчёт статистики «${title}»`,
      after: { title, periodFrom: from.toISOString(), periodTo: to.toISOString(), showJudgeCases: body.showJudgeCases },
    });

    reply.code(201);
    return report;
  });

  app.post("/api/servers/:serverId/reports/:id/publication", publish, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { published } = z.object({ published: z.boolean() }).parse(request.body);
    const changed = await ctx.prisma.$executeRaw`
      UPDATE "stats_reports" SET "unpublished_at" = ${published ? null : new Date()}
       WHERE "id" = ${id}::uuid AND "server_id" = ${request.serverId!}::uuid`;
    if (changed === 0) throw new NotFoundError("Отчёт", id);
    const row = await ctx.prisma.statsReport.findUnique({ where: { id }, select: { title: true } });
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: published ? "REPORT_REPUBLISHED" : "REPORT_UNPUBLISHED",
      entity: "stats_report",
      entityId: id,
      summary: `Отчёт статистики «${row?.title ?? id}» ${published ? "снова опубликован" : "снят с публикации"}`,
      after: { published },
    });
    return { ok: true, published };
  });

  app.patch("/api/servers/:serverId/reports/:id", publish, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = reportEditBody.parse(request.body);
    const serverId = request.serverId!;
    const report = await ctx.prisma.statsReport.findFirst({
      where: { id, serverId },
      select: { title: true, periodFrom: true, periodTo: true, payload: true },
    });
    if (!report) throw new NotFoundError("Отчёт", id);
    const previous = report.payload as unknown as PublishedReport;
    const title = body.title ?? report.title;
    const showJudgeCases = body.showJudgeCases ?? previous.showJudgeCases ?? false;

    let payload: PublishedReport = { ...previous, title, showJudgeCases };
    if (body.refresh || (showJudgeCases && !previous.showJudgeCases)) {
      const [snapshot, cases] = await Promise.all([
        collect(ctx, serverId, report.periodFrom, report.periodTo),
        resolvedCases(ctx, serverId, report.periodFrom, report.periodTo),
      ]);
      payload = { ...snapshot, judges: snapshot.judges, title, publishedAt: previous.publishedAt, showJudgeCases, cases };
    }
    if (!showJudgeCases) payload = { ...payload, judges: payload.judges.map((judge) => ({ ...judge, decidedCases: [], openCases: [] })) };

    await ctx.prisma.statsReport.update({ where: { id }, data: { title, payload: toJson(payload) } });

    const parts = [
      title !== report.title ? `название: ${report.title} → ${title}` : "",
      showJudgeCases !== Boolean(previous.showJudgeCases) ? `дела судей: ${showJudgeCases ? "показываются" : "скрыты"}` : "",
      body.refresh ? "данные пересобраны" : "",
    ].filter(Boolean);
    await audit(ctx, request, {
      serverId,
      action: "REPORT_UPDATED",
      entity: "stats_report",
      entityId: id,
      summary: `Отчёт статистики «${report.title}»: ${parts.join(", ") || "сохранён без изменений"}`,
      before: { title: report.title, showJudgeCases: Boolean(previous.showJudgeCases) },
      after: { title, showJudgeCases, refresh: Boolean(body.refresh) },
    });
    return { ok: true };
  });

  app.delete("/api/servers/:serverId/reports/:id", publish, async (request) => {
    const { id } = request.params as { id: string };
    const serverId = request.serverId!;
    const rows = (await captureRows(ctx.prisma, "stats_reports", "id", [id])).filter((row) => row.server_id === serverId);

    const deleted = await ctx.prisma.statsReport.deleteMany({
      where: { id, serverId },
    });

    if (deleted.count === 0) throw new NotFoundError("Отчёт", id);
    const title = String(rows[0]?.title ?? "без названия");
    await audit(ctx, request, {
      serverId,
      action: "REPORT_DELETED",
      entity: "stats_report",
      entityId: id,
      summary: `Удалён отчёт статистики «${title}»`,
      before: { title, snapshot: [{ table: "stats_reports", rows }] },
    });
    return { ok: true };
  });

  // Публичный отчёт.
  app.get("/api/public/reports/:slug", async (request) => {
    const { slug } = request.params as { slug: string };

    const rows = await ctx.prisma.$queryRaw<{ serverId: string; payload: unknown; unpublishedAt: Date | null }[]>`
      SELECT "server_id"::text AS "serverId", "payload", "unpublished_at" AS "unpublishedAt" FROM "stats_reports" WHERE "slug" = ${slug}`;
    const report = rows[0];
    if (!report) throw new NotFoundError("Отчёт", slug);

    if (report.unpublishedAt) {
      if (!(await guards.viewerHasScope(request, report.serverId, SCOPES.reportsPublish))) {
        throw new AppError("Отчёт снят с публикации", "UNPUBLISHED", 403);
      }
      return { ...publicPayload(report.payload), unpublished: true };
    }
    return publicPayload(report.payload);
  });
}

function publicPayload(payload: unknown): object {
  const report = (payload ?? {}) as { judges?: { memberId?: string; discordUserId?: string }[] } & Record<string, unknown>;
  if (!Array.isArray(report.judges)) return report;
  return {
    ...report,
    judges: report.judges.map(({ memberId, discordUserId: _discord, ...judge }) => ({
      ...judge,
      memberId: createHash("sha256").update(String(memberId ?? "")).digest("hex").slice(0, 16),
    })),
  };
}

async function collect(
  ctx: AppContext,
  serverId: string,
  from: Date,
  to: Date,
): Promise<StatsSnapshot> {
  const [received, statuses, judges] = await Promise.all([
    ctx.prisma.case.count({ where: { serverId, listedAsCase: true, discoveredAt: { gte: from, lte: to } } }),
    ctx.prisma.caseStatus.findMany({
      where: { serverId },
      select: {
        name: true,
        color: true,
        stage: true,
        statKind: true,
        _count: { select: { cases: { where: { listedAsCase: true, archivedAt: null } } } },
      },
      orderBy: { sortOrder: "asc" },
    }),
    judgeBreakdown(ctx, serverId, from, to),
  ]);

  const decided = await ctx.prisma.case.findMany({
    where: { serverId, listedAsCase: true, statusChangedAt: { gte: from, lte: to } },
    select: { status: { select: { statKind: true } } },
  });

  const countKind = (kind: string): number =>
    decided.filter((c) => c.status?.statKind === kind).length;

  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    totals: {
      received,
      accepted: countKind("ACCEPTED"),
      resolved: countKind("RESOLVED"),
      rejected: countKind("REJECTED"),
      open: statuses
        .filter((s) => s.statKind === "NEUTRAL" || s.statKind === "ACCEPTED")
        .reduce((sum, s) => sum + s._count.cases, 0),
    },
    judges,
    byStatus: statuses.map((s) => ({ name: s.name, color: s.color, stage: s.stage, count: s._count.cases })),
  };
}

// Разбивка по судьям.
async function judgeBreakdown(ctx: AppContext, serverId: string, from: Date, to: Date) {
  const rows = await ctx.prisma.caseAssignment.findMany({
    where: {
      case: { serverId, discoveredAt: { lte: to } },
      role: "JUDGE",
      assignedAt: { lte: to },
    },
    orderBy: { assignedAt: "desc" },
    select: {
      memberId: true,
      activeFlag: true,
      member: {
        select: { displayName: true, user: { select: { discordUserId: true, username: true } } },
      },
      case: {
        select: {
          id: true,
          title: true,
          url: true,
          statusChangedAt: true,
          status: { select: { name: true, color: true, stage: true, statKind: true } },
        },
      },
    },
  });

  const byMember = new Map<string, ReturnType<typeof emptyJudge>>();

  for (const row of rows) {
    const entry =
      byMember.get(row.memberId) ??
      emptyJudge(
        row.memberId,
        row.member.user.discordUserId,
        row.member.displayName ?? row.member.user.username,
      );

    const item = {
      id: row.case.id,
      title: row.case.title,
      url: row.case.url,
      status: row.case.status?.name ?? "без статуса",
      statusColor: row.case.status?.color ?? "8A8A88",
      statusStage: row.case.status?.stage ?? null,
      decidedAt: row.case.statusChangedAt?.toISOString() ?? null,
    };

    const decidedInPeriod =
      row.case.statusChangedAt &&
      row.case.statusChangedAt >= from &&
      row.case.statusChangedAt <= to;

    const kind = row.case.status?.statKind;
    const isDecision = kind === "RESOLVED" || kind === "REJECTED";

    if (decidedInPeriod && isDecision) {
      if (kind === "RESOLVED") entry.resolved++;
      else entry.rejected++;
      if (!entry.decidedCases.some((c) => c.id === item.id)) entry.decidedCases.push(item);
    } else if (row.activeFlag) {
      if (!entry.openCases.some((c) => c.id === item.id)) entry.openCases.push(item);
    }

    entry.assigned = entry.openCases.length;
    byMember.set(row.memberId, entry);
  }

  return [...byMember.values()].sort((a, b) => b.resolved - a.resolved || b.assigned - a.assigned);
}

const emptyJudge = (memberId: string, discordUserId: string, displayName: string) => ({
  memberId,
  discordUserId,
  displayName,
  assigned: 0,
  resolved: 0,
  rejected: 0,
  decidedCases: [] as JudgeCase[],
  openCases: [] as JudgeCase[],
});

interface JudgeCase {
  id: string;
  title: string;
  url: string;
  status: string;
  statusColor: string;
  statusStage: string | null;
  decidedAt: string | null;
}

async function resolvedCases(ctx: AppContext, serverId: string, from: Date, to: Date) {
  const rows = await ctx.prisma.case.findMany({
    where: {
      serverId,
      statusChangedAt: { gte: from, lte: to },
      status: { is: { statKind: { in: ["RESOLVED", "REJECTED"] } } },
    },
    orderBy: { statusChangedAt: "desc" },
    take: 500,
    select: {
      title: true,
      url: true,
      status: { select: { name: true } },
      assignments: {
        where: { role: "JUDGE" },
        orderBy: { assignedAt: "asc" },
        select: {
          member: { select: { displayName: true, user: { select: { username: true } } } },
        },
      },
    },
  });

  return rows.map((row) => ({
    title: row.title,
    url: row.url,
    status: row.status?.name ?? "—",
    judges: [
      ...new Set(row.assignments.map((a) => a.member.displayName ?? a.member.user.username)),
    ],
  }));
}
