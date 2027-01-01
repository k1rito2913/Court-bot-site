import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError } from "@court/shared";
import {
  COURT_TIME_ZONE,
  buildEconomyReport,
  calculateKpi,
  normalizeWeights,
  rankByKpi,
  customPeriod,
  resolvePeriod,
  suggestedBonusFund,
  validateBonusDistribution,
  type PeriodKind,
  type ReportableOperation,
} from "@court/core";
import { SqlKpiRepository, fromCents, prismaExecutor, toCents } from "@court/db";
import type { AppContext } from "../context";
import { audit } from "../audit";
import { SCOPES, type Guards } from "../middleware/rbac";
import { captureRows } from "../snapshots";

const periodQuery = z.object({
  period: z.enum(["today", "day", "week", "month", "custom"]).default("month"),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

const settingsBody = z.object({
  organizationPercent: z.number().min(0).max(100).optional(),
  rehabilitationThreadId: z.string().nullable().optional(),
  paroleThreadId: z.string().nullable().optional(),
  kpiWeightLoad: z.number().min(0).max(1).optional(),
  kpiWeightAccept: z.number().min(0).max(1).optional(),
  kpiWeightTime: z.number().min(0).max(1).optional(),
  kpiNormDays: z.number().int().min(1).max(3650).optional(),
});

const priceBody = z.object({
  key: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  price: z.number().min(0),
  isActive: z.boolean().default(true),
});

const bonusBody = z.object({
  fundAmount: z.number().positive(),
  comment: z.string().max(500).optional(),
  periodFrom: z.string().datetime().optional(),
  periodTo: z.string().datetime().optional(),
  carryOver: z.boolean().optional(),
  autoFund: z.boolean().optional(),
  shares: z
    .array(z.object({ memberId: z.string().uuid(), amount: z.number().positive() }))
    .min(1)
    .max(100),
});

const money = (cents: number) => `$${(cents / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}`;

function describePriceChange(
  old: { price: number; name: string; isActive: boolean } | null,
  next: { name: string; price: number; isActive: boolean },
): string {
  if (!old) return `Задана стоимость услуги «${next.name}»: ${money(next.price)}${next.isActive ? "" : " (не начисляется)"}`;
  const parts = [
    old.price !== next.price ? `стоимость ${money(old.price)} → ${money(next.price)}` : "",
    old.name !== next.name ? `название «${old.name}» → «${next.name}»` : "",
    old.isActive !== next.isActive ? (next.isActive ? "снова начисляется" : "больше не начисляется") : "",
  ].filter(Boolean);
  return `Услуга «${next.name}»: ${parts.length ? parts.join(", ") : "сохранена без изменений"}`;
}

function describeSettingsChange(
  before: { p: string | null; rehab: string | null; parole: string | null; wLoad: string | null; wAccept: string | null; wTime: string | null; norm: number | null } | null,
  body: Record<string, unknown>,
): string {
  const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  const pct = (value: number | null) => (value === null ? "—" : `${value}%`);
  const weight = (value: number | null) => (value === null ? "—" : String(value));
  const parts: string[] = [];
  const cmp = (label: string, was: number | null, now: unknown, fmt: (v: number | null) => string) => {
    if (now === undefined || now === null) return;
    if (num(now) !== was) parts.push(`${label} ${fmt(was)} → ${fmt(num(now))}`);
  };
  cmp("процент организации", num(before?.p), body.organizationPercent, pct);
  cmp("вес нагрузки KPI", num(before?.wLoad), body.kpiWeightLoad, weight);
  cmp("вес принятых KPI", num(before?.wAccept), body.kpiWeightAccept, weight);
  cmp("вес сроков KPI", num(before?.wTime), body.kpiWeightTime, weight);
  cmp("норма дней KPI", before?.norm ?? null, body.kpiNormDays, (v) => (v === null ? "—" : String(v)));
  const thread = (label: string, was: string | null, now: unknown) => {
    if (now === undefined || now === null) return;
    const next = String(now) || null;
    if (next !== was) parts.push(`${label}: ${was ?? "не задана"} → ${next ?? "не задана"}`);
  };
  thread("ветка реабилитаций", before?.rehab ?? null, body.rehabilitationThreadId);
  thread("ветка УДО", before?.parole ?? null, body.paroleThreadId);
  return parts.join(", ");
}

const bonusEditBody = z.object({
  fundAmount: z.number().positive().optional(),
  comment: z.string().max(500).nullable().optional(),
  periodFrom: z.string().datetime().nullable().optional(),
  periodTo: z.string().datetime().nullable().optional(),
  carryOver: z.boolean().optional(),
  shares: z.array(z.object({ id: z.string().uuid(), amount: z.number().positive() })).max(100).optional(),
});

const bonusFundQuery = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

export const BONUS_TRANSFER_RATE = 1.03;

// Сумма перевода с учётом комиссии.
export function bonusTransferAmount(amountCents: number): number {
  return Math.round(amountCents / BONUS_TRANSFER_RATE / 100) * 100;
}

function offsetMinutes(timezone: string, at: Date): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      timeZoneName: "longOffset",
    }).formatToParts(at);

    const raw = parts.find((part) => part.type === "timeZoneName")?.value ?? "";
    const match = /GMT([+-])(\d{2}):(\d{2})/.exec(raw);
    if (!match) return 0;

    const sign = match[1] === "-" ? -1 : 1;
    return sign * (Number(match[2]) * 60 + Number(match[3]));
  } catch {
    return 0;
  }
}

export function registerEconomyRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: Guards,
): void {
  const view = { preHandler: guards.requireServerAccess(SCOPES.economyView) };
  const manage = { preHandler: guards.requireServerAccess(SCOPES.economyManage) };
  const issue = { preHandler: guards.requireServerAccess(SCOPES.economyIssue) };
  const sql = prismaExecutor(ctx.prisma);

  async function periodOf(_serverId: string, query: z.infer<typeof periodQuery>) {
    if (query.period === "custom") {
      if (!query.from || !query.to) {
        throw new AppError("Для произвольного периода нужны обе границы", "VALIDATION_ERROR", 400);
      }
      return customPeriod(new Date(query.from), new Date(query.to));
    }

    const now = new Date();

    return resolvePeriod(
      query.period as Exclude<PeriodKind, "custom">,
      now,
      offsetMinutes(COURT_TIME_ZONE, now),
    );
  }

  const bonusPeriod = (query: { from?: string; to?: string }) => {
    if (query.from && query.to) return customPeriod(new Date(query.from), new Date(query.to));

    const now = new Date();
    return resolvePeriod("week", now, offsetMinutes(COURT_TIME_ZONE, now));
  };

  // Доля судебной власти за период (без самих премий).
  const employeeIncomeFor = async (serverId: string, period: { from: Date; to: Date }) => {
    const rows = await sql.query<{ amount: string }>(
      `SELECT COALESCE(SUM(amount_employee), 0)::text AS amount
         FROM financial_operations
        WHERE server_id = $1 AND status = 'POSTED' AND type <> 'BONUS'
          AND occurred_at >= $2 AND occurred_at < $3`,
      [serverId, period.from, period.to],
    );

    return toCents(rows[0]?.amount ?? "0");
  };

  // Остаток премиального фонда, перенесённый на следующие недели и ещё не использованный.
  const outstandingCarryover = async (serverId: string) => {
    const rows = await sql.query<{ amount: string }>(
      `SELECT GREATEST(COALESCE(SUM(carry_out_amount), 0) - COALESCE(SUM(carry_in_amount), 0), 0)::text AS amount
         FROM bonus_payouts
        WHERE server_id = $1`,
      [serverId],
    );

    return toCents(rows[0]?.amount ?? "0");
  };

  app.get("/api/servers/:serverId/economy/report", view, async (request) => {
    const query = periodQuery.parse(request.query);
    const serverId = request.serverId!;
    const period = await periodOf(serverId, query);

    const rows = await sql.query<{
      type: ReportableOperation["type"];
      status: ReportableOperation["status"];
      member_id: string | null;
      amount_total: string;
      amount_organization: string;
      amount_employee: string;
      occurred_at: Date | string;
    }>(
      `SELECT type, status, member_id,
              amount_total::text AS amount_total,
              amount_organization::text AS amount_organization,
              amount_employee::text AS amount_employee,
              occurred_at
         FROM financial_operations
        WHERE server_id = $1 AND occurred_at >= $2 AND occurred_at < $3`,
      [serverId, period.from, period.to],
    );

    const report = buildEconomyReport(
      rows.map((row) => ({
        type: row.type,
        status: row.status,
        memberId: row.member_id,
        amountTotal: toCents(row.amount_total),
        amountOrganization: toCents(row.amount_organization),
        amountEmployee: toCents(row.amount_employee),
        occurredAt: new Date(row.occurred_at),
      })),
      period,
    );

    const claims = await sql.query<{ key: string; name: string; amount: string; count: string }>(
      `SELECT o.idempotency_key                          AS key,
              COALESCE(MAX(o.comment), 'Без типа')       AS name,
              SUM(o.amount_total)::text                  AS amount,
              COUNT(*)::text                             AS count
         FROM financial_operations o
        WHERE o.server_id = $1
          AND o.type = 'CLAIM'
          AND o.status = 'POSTED'
          AND o.occurred_at >= $2 AND o.occurred_at < $3
        GROUP BY o.idempotency_key`,
      [serverId, period.from, period.to],
    );

    const byClaimType = [...
      claims
        .reduce((acc, row) => {
          const current = acc.get(row.name) ?? { name: row.name, amount: 0, operations: 0 };
          current.amount += toCents(row.amount);
          current.operations += Number(row.count);
          acc.set(row.name, current);
          return acc;
        }, new Map<string, { name: string; amount: number; operations: number }>())
        .values(),
    ].sort((a, b) => b.amount - a.amount);

    const members = await ctx.prisma.serverMember.findMany({
      where: { id: { in: report.employees.map((e) => e.memberId) } },
      select: { id: true, displayName: true, user: { select: { username: true } } },
    });
    const nameOf = new Map(
      members.map((m) => [m.id, m.displayName ?? m.user.username ?? "—"] as const),
    );

    return {
      ...report,
      byClaimType,
      period: { kind: period.kind, from: period.from, to: period.to },
      employees: report.employees.map((entry) => ({
        ...entry,
        displayName: nameOf.get(entry.memberId) ?? "—",
      })),
    };
  });

  app.get("/api/servers/:serverId/economy/operations", view, async (request) => {
    const query = periodQuery.extend({ take: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(request.query);
    const serverId = request.serverId!;
    const period = await periodOf(serverId, query);

    const rows = await sql.query<Record<string, unknown>>(
      `SELECT o.id, o.type, o.status,
              o.amount_total::text        AS "amountTotal",
              o.amount_organization::text AS "amountOrganization",
              o.amount_employee::text     AS "amountEmployee",
              o.organization_percent::text AS "organizationPercent",
              o.comment, o.occurred_at AS "occurredAt", o.case_id AS "caseId",
              o.reversed_reason AS "reversedReason",
              m.display_name AS "memberName"
         FROM financial_operations o
         LEFT JOIN server_members m ON m.id = o.member_id
        WHERE o.server_id = $1 AND o.occurred_at >= $2 AND o.occurred_at < $3
        ORDER BY o.occurred_at DESC
        LIMIT $4`,
      [serverId, period.from, period.to, query.take],
    );

    return {
      period: { kind: period.kind, from: period.from, to: period.to },
      items: rows.map((row) => ({
        ...row,
        amountTotal: toCents(row.amountTotal),
        amountOrganization: toCents(row.amountOrganization),
        amountEmployee: toCents(row.amountEmployee),
        organizationPercent: Number(row.organizationPercent),
      })),
    };
  });

  // KPI судей.
  app.get("/api/servers/:serverId/economy/kpi", view, async (request) => {
    const query = periodQuery.parse(request.query);
    const serverId = request.serverId!;
    const period = await periodOf(serverId, query);

    const config = await sql.query<{
      load: string;
      accept: string;
      time: string;
      norm: number;
    }>(
      `SELECT kpi_weight_load::text AS load, kpi_weight_accept::text AS accept,
              kpi_weight_time::text AS time, kpi_norm_days AS norm
         FROM economy_settings WHERE server_id = $1`,
      [serverId],
    );

    const weights = normalizeWeights(
      config[0]
        ? {
            load: Number(config[0].load),
            accept: Number(config[0].accept),
            time: Number(config[0].time),
          }
        : null,
    );
    const normDays = config[0]?.norm ?? 60;

    const counters = await new SqlKpiRepository(sql).counters(serverId, period.from, period.to);

    const rows = counters.judges.map((judge) => ({
      memberId: judge.memberId,
      displayName: judge.displayName,
      counters: judge,
      kpi: calculateKpi(
        {
          totalClaims: counters.totalClaims,
          judgeClaims: judge.judgeClaims,
          accepted: judge.accepted,
          returned: judge.returned,
          rejected: judge.rejected,
          averageDays: judge.averageDays,
          normDays,
        },
        weights,
      ),
    }));

    return {
      period: { kind: period.kind, from: period.from, to: period.to },
      totalClaims: counters.totalClaims,
      normDays,
      weights,
      judges: rankByKpi(rows),
    };
  });

  app.get("/api/servers/:serverId/economy/settings", view, async (request) => {
    const rows = await sql.query<Record<string, unknown>>(
      `SELECT organization_percent::text AS "organizationPercent",
              currency,
              rehabilitation_thread_id AS "rehabilitationThreadId",
              parole_thread_id         AS "paroleThreadId",
              kpi_weight_load::text     AS "kpiWeightLoad",
              kpi_weight_accept::text   AS "kpiWeightAccept",
              kpi_weight_time::text     AS "kpiWeightTime",
              kpi_norm_days             AS "kpiNormDays"
         FROM economy_settings WHERE server_id = $1`,
      [request.serverId!],
    );

    const row = rows[0];

    if (!row) {
      return {
        organizationPercent: 20,
        currency: "USD",
        rehabilitationThreadId: null,
        paroleThreadId: null,
        kpiWeightLoad: 0.3,
        kpiWeightAccept: 0.4,
        kpiWeightTime: 0.3,
        kpiNormDays: 60,
      };
    }

    return {
      ...row,
      organizationPercent: Number(row.organizationPercent),
      kpiWeightLoad: Number(row.kpiWeightLoad),
      kpiWeightAccept: Number(row.kpiWeightAccept),
      kpiWeightTime: Number(row.kpiWeightTime),
    };
  });

  app.put("/api/servers/:serverId/economy/settings", manage, async (request) => {
    const body = settingsBody.parse(request.body);
    const serverId = request.serverId!;

    const weights = [body.kpiWeightLoad, body.kpiWeightAccept, body.kpiWeightTime];

    if (weights.every((value) => value !== undefined)) {
      const sum = weights.reduce<number>((acc, value) => acc + (value ?? 0), 0);
      if (Math.abs(sum - 1) > 0.001) {
        throw new AppError("Сумма весов KPI должна равняться единице", "VALIDATION_ERROR", 400);
      }
    }

    const before = await sql.query<{
      p: string | null;
      rehab: string | null;
      parole: string | null;
      wLoad: string | null;
      wAccept: string | null;
      wTime: string | null;
      norm: number | null;
    }>(
      `SELECT organization_percent::text AS p, rehabilitation_thread_id AS rehab, parole_thread_id AS parole,
              kpi_weight_load::text AS "wLoad", kpi_weight_accept::text AS "wAccept", kpi_weight_time::text AS "wTime",
              kpi_norm_days AS norm
         FROM economy_settings WHERE server_id = $1`,
      [serverId],
    );

    await sql.query(
      `INSERT INTO economy_settings (
         server_id, organization_percent,
         rehabilitation_thread_id, parole_thread_id,
         kpi_weight_load, kpi_weight_accept, kpi_weight_time, kpi_norm_days,
         updated_by_id, updated_at
       )
       VALUES ($1, COALESCE($2::numeric, 20),
               NULLIF($3, ''), NULLIF($4, ''),
               COALESCE($5::numeric, 0.30), COALESCE($6::numeric, 0.40),
               COALESCE($7::numeric, 0.30), COALESCE($8::int, 60), $9, NOW())
       ON CONFLICT (server_id) DO UPDATE SET
         organization_percent = COALESCE($2::numeric, economy_settings.organization_percent),
         -- Пустая строка стирает ветку, отсутствие поля оставляет прежнюю
         rehabilitation_thread_id = CASE
           WHEN $3 IS NULL THEN economy_settings.rehabilitation_thread_id
           ELSE NULLIF($3, '')
         END,
         parole_thread_id = CASE
           WHEN $4 IS NULL THEN economy_settings.parole_thread_id
           ELSE NULLIF($4, '')
         END,
         kpi_weight_load   = COALESCE($5::numeric, economy_settings.kpi_weight_load),
         kpi_weight_accept = COALESCE($6::numeric, economy_settings.kpi_weight_accept),
         kpi_weight_time   = COALESCE($7::numeric, economy_settings.kpi_weight_time),
         kpi_norm_days     = COALESCE($8::int, economy_settings.kpi_norm_days),
         updated_by_id = $9,
         updated_at = NOW()`,
      [
        serverId,
        body.organizationPercent ?? null,
        body.rehabilitationThreadId ?? null,
        body.paroleThreadId ?? null,
        body.kpiWeightLoad ?? null,
        body.kpiWeightAccept ?? null,
        body.kpiWeightTime ?? null,
        body.kpiNormDays ?? null,
        request.currentUser!.userId,
      ],
    );

    await audit(ctx, request, {
      serverId,
      action: "ECONOMY_SETTINGS_UPDATED",
      entity: "economy",
      entityId: serverId,
      summary: `Изменены настройки экономики: ${describeSettingsChange(before[0] ?? null, body) || "без изменений"}`,
      before: { organizationPercent: before[0]?.p ?? null },
      after: body,
    });

    return { ok: true };
  });

  app.get("/api/servers/:serverId/economy/price-options", view, async (request) => {
    const configs = await ctx.prisma.parserConfig.findMany({
      where: { serverId: request.serverId! },
      orderBy: { name: "asc" },
      select: { id: true, name: true, displayName: true },
    });

    return [
      ...configs.map((config) => ({
        key: `claim:${config.id}`,
        suggestedName: config.displayName ?? config.name,
      })),
      { key: "claim_default", suggestedName: "Без раздела (заведено вручную)" },
    ];
  });

  app.get("/api/servers/:serverId/economy/prices", view, async (request) => {
    const rows = await sql.query<Record<string, unknown>>(
      `SELECT id, key, name, price::text AS price, is_active AS "isActive",
              effective_from AS "effectiveFrom"
         FROM service_prices
        WHERE server_id = $1 AND effective_to IS NULL
        ORDER BY name`,
      [request.serverId!],
    );

    return rows.map((row) => ({ ...row, price: toCents(row.price) }));
  });

  // Новая цена услуги.
  app.put("/api/servers/:serverId/economy/prices", manage, async (request) => {
    const body = priceBody.parse(request.body);
    const serverId = request.serverId!;
    const [old] = await sql.query<{ price: string; name: string; isActive: boolean }>(
      `SELECT price::text AS price, name, is_active AS "isActive" FROM service_prices
        WHERE server_id = $1 AND key = $2 AND effective_to IS NULL`,
      [serverId, body.key],
    );

    await ctx.prisma.$transaction(async (tx) => {
      const inner = prismaExecutor(tx as never);

      await inner.query(
        `UPDATE service_prices SET effective_to = NOW()
          WHERE server_id = $1 AND key = $2 AND effective_to IS NULL`,
        [serverId, body.key],
      );

      await inner.query(
        `INSERT INTO service_prices (id, server_id, key, name, price, is_active, created_by_id)
         VALUES (gen_random_uuid(), $1, $2, $3, $4::numeric, $5, $6)`,
        [serverId, body.key, body.name, fromCents(body.price), body.isActive, request.currentUser!.userId],
      );
    });

    await audit(ctx, request, {
      serverId,
      action: "ECONOMY_PRICE_UPDATED",
      entity: "service_price",
      entityId: body.key,
      summary: describePriceChange(old ? { price: toCents(old.price), name: old.name, isActive: old.isActive } : null, body),
      before: old ? { price: toCents(old.price), name: old.name, isActive: old.isActive } : undefined,
      after: body,
    });

    return { ok: true };
  });

  // Снятие цены.
  app.delete("/api/servers/:serverId/economy/prices/:key", manage, async (request) => {
    const { key } = z.object({ key: z.string().min(1) }).parse(request.params);
    const serverId = request.serverId!;
    const [closing] = await sql.query<{ id: string; price: string; name: string }>(
      `SELECT id, price::text AS price, name FROM service_prices WHERE server_id = $1 AND key = $2 AND effective_to IS NULL`,
      [serverId, key],
    );

    await sql.query(
      `UPDATE service_prices SET effective_to = NOW()
        WHERE server_id = $1 AND key = $2 AND effective_to IS NULL`,
      [serverId, key],
    );

    await audit(ctx, request, {
      serverId,
      action: "ECONOMY_PRICE_CLOSED",
      entity: "service_price",
      entityId: key,
      summary: closing
        ? `Тип обращения «${closing.name}» снят с учёта (стоимость была ${money(toCents(closing.price))}): новые обращения по нему не начисляются`
        : `Стоимость типа обращения «${key}» снята с учёта`,
      before: closing ? { priceId: closing.id, price: toCents(closing.price), name: closing.name } : undefined,
    });

    return { ok: true };
  });

  // Списки на премии.
  app.get("/api/servers/:serverId/economy/bonuses", view, async (request) => {
    const rows = await sql.query<Record<string, unknown>>(
      `SELECT p.id,
              p.fund_amount::text AS "fundAmount",
              p.carry_out_amount::text AS "carryOutAmount",
              p.carry_in_amount::text  AS "carryInAmount",
              p.comment,
              p.period_from AS "periodFrom",
              p.period_to   AS "periodTo",
              p.created_at  AS "createdAt",
              p.unpublished_at AS "unpublishedAt",
              u.username    AS "authorName",
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', s.id,
                    'memberId', s.member_id,
                    'memberName', COALESCE(s.member_nickname, '—'),
                    'passport', s.member_passport,
                    'positionName', s.position_name,
                    'amount', s.amount::text,
                    'issuedAt', s.issued_at,
                    'issuedBy', COALESCE(im.display_name, iu.global_name, iu.username)
                  )
                  -- Порядок постоянный: по сумме, при равных — по имени и затем по записи.
                  -- Без второго ключа строки с равной суммой менялись местами после отметки «Выдано»
                  ORDER BY s.amount DESC, s.member_nickname ASC NULLS LAST, s.id ASC
                ) FILTER (WHERE s.id IS NOT NULL), '[]'
              ) AS shares
         FROM bonus_payouts p
         JOIN users u ON u.id = p.created_by_id
         LEFT JOIN bonus_shares s ON s.payout_id = p.id
         LEFT JOIN users iu ON iu.id = s.issued_by_id
         LEFT JOIN server_members im ON im.user_id = s.issued_by_id AND im.server_id = p.server_id
        WHERE p.server_id = $1
        GROUP BY p.id, u.username
        ORDER BY p.created_at DESC
        LIMIT 50`,
      [request.serverId!],
    );

    return rows.map((row) => ({
      ...row,
      fundAmount: toCents(row.fundAmount),
      carryOutAmount: toCents(row.carryOutAmount),
      carryInAmount: toCents(row.carryInAmount),
      shares: (
        row.shares as {
          id: string;
          memberId: string;
          memberName: string;
          passport: string | null;
          positionName: string | null;
          amount: string;
          issuedAt: string | null;
          issuedBy: string | null;
        }[]
      ).map((share) => {
        const amount = toCents(share.amount);

        return {
          ...share,
          amount,
          transferAmount: bonusTransferAmount(amount),
        };
      }),
    }));
  });

  type BonusSheetView = {
    id: string;
    fundAmount: number;
    carryOutAmount: number;
    carryInAmount: number;
    comment: string | null;
    periodFrom: string | null;
    periodTo: string | null;
    unpublishedAt: string | null;
    shares: { id: string; memberId: string; amount: number; transferAmount: number; issuedBy?: string | null }[];
  };

  async function bonusSheet(serverId: string, id: string, publicView = false): Promise<BonusSheetView> {
    const rows = await sql.query<Record<string, unknown>>(
      `SELECT p.id,
              p.fund_amount::text AS "fundAmount",
              p.carry_out_amount::text AS "carryOutAmount",
              p.carry_in_amount::text  AS "carryInAmount",
              p.comment,
              p.period_from AS "periodFrom",
              p.period_to   AS "periodTo",
              p.created_at  AS "createdAt",
              p.unpublished_at AS "unpublishedAt",
              u.username    AS "authorName",
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', s.id,
                    'memberId', s.member_id,
                    'memberName', COALESCE(s.member_nickname, '—'),
                    'passport', s.member_passport,
                    'positionName', s.position_name,
                    'amount', s.amount::text,
                    'issuedAt', s.issued_at,
                    'issuedBy', COALESCE(im.display_name, iu.global_name, iu.username)
                  )
                  -- Порядок постоянный: по сумме, при равных — по имени и затем по записи.
                  -- Без второго ключа строки с равной суммой менялись местами после отметки «Выдано»
                  ORDER BY s.amount DESC, s.member_nickname ASC NULLS LAST, s.id ASC
                ) FILTER (WHERE s.id IS NOT NULL), '[]'
              ) AS shares
         FROM bonus_payouts p
         JOIN users u ON u.id = p.created_by_id
         LEFT JOIN bonus_shares s ON s.payout_id = p.id
         LEFT JOIN users iu ON iu.id = s.issued_by_id
         LEFT JOIN server_members im ON im.user_id = s.issued_by_id AND im.server_id = p.server_id
        WHERE p.id = $1 AND p.server_id = $2
        GROUP BY p.id, u.username`,
      [id, serverId],
    );

    const row = rows[0];
    if (!row) throw new AppError("Список на премии не найден", "NOT_FOUND", 404);

    const { authorName, ...head } = row as Record<string, unknown>;
    return {
      ...((publicView ? head : { ...head, authorName }) as Omit<BonusSheetView, "fundAmount" | "carryOutAmount" | "carryInAmount" | "shares">),
      fundAmount: toCents(row.fundAmount),
      carryOutAmount: toCents(row.carryOutAmount),
      carryInAmount: toCents(row.carryInAmount),
      shares: (row.shares as { id: string; memberId: string; amount: string; issuedBy?: string | null }[]).map((share) => {
        const amount = toCents(share.amount);
        const { issuedBy, memberId, ...rest } = share;
        return { ...(publicView ? rest : { ...rest, memberId, issuedBy }), amount, transferAmount: bonusTransferAmount(amount) } as BonusSheetView["shares"][number];
      }),
    };
  }

  // Предлагаемый фонд премий: доля судебной власти за период и остаток прошлых недель.
  app.get("/api/servers/:serverId/economy/bonuses/fund", view, async (request) => {
    const query = bonusFundQuery.parse(request.query);
    const serverId = request.serverId!;
    const period = bonusPeriod(query);
    const employeeIncome = await employeeIncomeFor(serverId, period);
    const carryover = await outstandingCarryover(serverId);

    return {
      period: { kind: period.kind, from: period.from, to: period.to },
      employeeIncome,
      carryover,
      total: suggestedBonusFund(employeeIncome, carryover),
    };
  });

  app.get("/api/servers/:serverId/economy/bonuses/:id", view, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return bonusSheet(request.serverId!, id);
  });

  // Публичный список на премии.
  app.get("/api/public/bonus/:id", async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);

    const owner = await sql.query<{ server_id: string }>(
      `SELECT server_id FROM bonus_payouts WHERE id = $1`,
      [id],
    );

    const serverId = owner[0]?.server_id;
    if (!serverId) throw new AppError("Список на премии не найден", "NOT_FOUND", 404);

    const sheet = await bonusSheet(serverId, id, true);
    if (sheet.unpublishedAt && !(await guards.viewerHasScope(request, serverId, SCOPES.economyIssue))) {
      throw new AppError("Список на премии снят с публикации", "UNPUBLISHED", 403);
    }
    return sheet;
  });

  app.post("/api/servers/:serverId/economy/bonuses/:id/publication", issue, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { published } = z.object({ published: z.boolean() }).parse(request.body);
    const serverId = request.serverId!;
    const updated = await sql.query<{ id: string; fund: string; comment: string | null; periodFrom: Date | null; periodTo: Date | null }>(
      `UPDATE bonus_payouts SET unpublished_at = $3 WHERE id = $1 AND server_id = $2
       RETURNING id, fund_amount::text AS fund, comment, period_from AS "periodFrom", period_to AS "periodTo"`,
      [id, serverId, published ? null : new Date()],
    );
    if (updated.length === 0) throw new AppError("Список на премии не найден", "NOT_FOUND", 404);
    const row = updated[0]!;
    const day = (d: Date | null) => (d ? new Date(d).toLocaleDateString("ru-RU", { timeZone: COURT_TIME_ZONE }) : "…");
    const which =
      row.periodFrom || row.periodTo ? `за ${day(row.periodFrom)} — ${day(row.periodTo)}` : row.comment ? `«${row.comment}»` : "без периода";
    const label = `${which}, фонд ${money(toCents(row.fund))}`;
    await audit(ctx, request, {
      serverId,
      action: published ? "BONUS_PAYOUT_PUBLISHED" : "BONUS_PAYOUT_UNPUBLISHED",
      entity: "bonus_payout",
      entityId: id,
      summary: published ? `Список на премии ${label} опубликован` : `Список на премии ${label} снят с публикации`,
    });
    return { ok: true, published };
  });

  // Правка списка на премии.
  app.patch("/api/servers/:serverId/economy/bonuses/:id", issue, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = bonusEditBody.parse(request.body);
    const serverId = request.serverId!;
    const before = await bonusSheet(serverId, id);
    const current = before.shares;

    const amounts = new Map(current.map((share) => [share.id, share.amount]));
    for (const share of body.shares ?? []) {
      if (!amounts.has(share.id)) throw new AppError("В списке нет такого получателя", "VALIDATION_ERROR", 400);
      amounts.set(share.id, Math.round(share.amount));
    }
    const fund = body.fundAmount !== undefined ? Math.round(body.fundAmount) : before.fundAmount;
    const nextShares = current.map((share) => ({ memberId: share.memberId, amount: amounts.get(share.id)! }));
    const allowRemainder = body.carryOver ?? before.carryOutAmount > 0;
    const check = validateBonusDistribution(fund, nextShares, { allowRemainder });
    if (!check.ok) throw new AppError(check.reason, "VALIDATION_ERROR", 400);
    const distributed = nextShares.reduce((sum, share) => sum + share.amount, 0);
    const carryOut = allowRemainder ? Math.max(0, fund - distributed) : 0;

    await ctx.prisma.$transaction(async (tx) => {
      const inner = prismaExecutor(tx as never);
      await inner.query(
        `UPDATE bonus_payouts
            SET fund_amount = $3::numeric,
                carry_out_amount = $10::numeric,
                comment = CASE WHEN $4 THEN $5 ELSE comment END,
                period_from = CASE WHEN $6 THEN $7::timestamp ELSE period_from END,
                period_to = CASE WHEN $8 THEN $9::timestamp ELSE period_to END
          WHERE id = $1 AND server_id = $2`,
        [
          id,
          serverId,
          fromCents(fund),
          body.comment !== undefined,
          body.comment ?? null,
          body.periodFrom !== undefined,
          body.periodFrom ?? null,
          body.periodTo !== undefined,
          body.periodTo ?? null,
          fromCents(carryOut),
        ],
      );
      for (const share of current) {
        const amount = amounts.get(share.id)!;
        if (amount === share.amount) continue;
        await inner.query(`UPDATE bonus_shares SET amount = $2::numeric WHERE id = $1`, [share.id, fromCents(amount)]);
        await inner.query(
          `UPDATE financial_operations SET amount_total = $3::numeric, amount_employee = $3::numeric, updated_at = NOW()
            WHERE bonus_payout_id = $1 AND member_id = $2 AND type = 'BONUS'`,
          [id, share.memberId, fromCents(amount)],
        );
      }
    });

    await audit(ctx, request, {
      serverId,
      action: "BONUS_PAYOUT_UPDATED",
      entity: "bonus_payout",
      entityId: id,
      summary: `Изменён список на премии: ${
        [
          fund !== before.fundAmount ? `фонд ${money(before.fundAmount)} → ${money(fund)}` : "",
          carryOut !== before.carryOutAmount
            ? `остаток на следующую неделю ${money(before.carryOutAmount)} → ${money(carryOut)}`
            : "",
          ...current
            .filter((share) => amounts.get(share.id) !== share.amount)
            .map((share) => `${(share as { memberName?: string }).memberName ?? "сотрудник"} ${money(share.amount)} → ${money(amounts.get(share.id)!)}`),
          body.comment !== undefined && (body.comment ?? null) !== (before.comment ?? null) ? `основание «${before.comment ?? "—"}» → «${body.comment ?? "—"}»` : "",
        ]
          .filter(Boolean)
          .join(", ") || "период или основание"
      }`,
      before: { fundAmount: before.fundAmount, carryOutAmount: before.carryOutAmount, comment: before.comment ?? null, periodFrom: before.periodFrom ?? null, periodTo: before.periodTo ?? null },
      after: { fundAmount: fund, carryOutAmount: carryOut, comment: body.comment ?? before.comment ?? null, periodFrom: body.periodFrom ?? before.periodFrom ?? null, periodTo: body.periodTo ?? before.periodTo ?? null },
    });
    return bonusSheet(serverId, id);
  });

  // Удаление списка на премии.
  app.delete("/api/servers/:serverId/economy/bonuses/:id", issue, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const serverId = request.serverId!;
    const sheet = await bonusSheet(serverId, id);
    const snapshot = [
      { table: "bonus_payouts" as const, rows: await captureRows(ctx.prisma, "bonus_payouts", "id", [id]) },
      { table: "bonus_shares" as const, rows: await captureRows(ctx.prisma, "bonus_shares", "payout_id", [id]) },
      { table: "financial_operations" as const, rows: await captureRows(ctx.prisma, "financial_operations", "bonus_payout_id", [id]) },
    ];
    await ctx.prisma.$transaction(async (tx) => {
      const inner = prismaExecutor(tx as never);
      await inner.query(`DELETE FROM financial_operations WHERE bonus_payout_id = $1 AND server_id = $2`, [id, serverId]);
      await inner.query(`DELETE FROM bonus_shares WHERE payout_id = $1`, [id]);
      await inner.query(`DELETE FROM bonus_payouts WHERE id = $1 AND server_id = $2`, [id, serverId]);
    });
    await audit(ctx, request, {
      serverId,
      action: "BONUS_PAYOUT_DELETED",
      entity: "bonus_payout",
      entityId: id,
      summary: `Удалён список на премии: фонд $${(sheet.fundAmount / 100).toLocaleString("ru-RU")}, получателей ${sheet.shares.length}`,
      before: { fundAmount: sheet.fundAmount, comment: sheet.comment ?? null, shares: sheet.shares.length, snapshot },
    });
    return { ok: true };
  });

  app.post("/api/servers/:serverId/economy/bonuses/:id/shares/:shareId", issue, async (request) => {
    const params = z
      .object({ id: z.string().uuid(), shareId: z.string().uuid() })
      .parse(request.params);
    const { issued } = z.object({ issued: z.boolean() }).parse(request.body);
    const serverId = request.serverId!;

    const updated = await sql.query<{ id: string; amount: string; name: string | null }>(
      `UPDATE bonus_shares s
          SET issued_at = $4, issued_by_id = $5
         FROM bonus_payouts p
        WHERE s.payout_id = p.id
          AND s.id = $1 AND p.id = $2 AND p.server_id = $3
        RETURNING s.id, s.amount::text AS amount,
                  (SELECT COALESCE(m.display_name, u.global_name, u.username)
                     FROM server_members m JOIN users u ON u.id = m.user_id WHERE m.id = s.member_id) AS name`,
      [
        params.shareId,
        params.id,
        serverId,
        issued ? new Date() : null,
        issued ? request.currentUser!.userId : null,
      ],
    );

    if (updated.length === 0) throw new AppError("Премия не найдена", "NOT_FOUND", 404);

    await audit(ctx, request, {
      serverId,
      action: issued ? "BONUS_SHARE_ISSUED" : "BONUS_SHARE_UNISSUED",
      entity: "bonus_share",
      entityId: params.shareId,
      summary: `${issued ? "Премия выдана" : "Снята отметка о выдаче премии"}: ${updated[0]!.name ?? "сотрудник"}, ${money(toCents(updated[0]!.amount))}`,
      after: { issued },
    });

    return { ok: true };
  });

  // Выдача премий.
  app.post("/api/servers/:serverId/economy/bonuses", manage, async (request) => {
    const body = bonusBody.parse(request.body);
    const serverId = request.serverId!;

    const period = bonusPeriod({ from: body.periodFrom, to: body.periodTo });
    const outstanding = await outstandingCarryover(serverId);
    const employeeIncome = body.autoFund ? await employeeIncomeFor(serverId, period) : 0;
    const fund = body.autoFund
      ? suggestedBonusFund(employeeIncome, outstanding)
      : Math.round(body.fundAmount);
    const carryIn = body.autoFund ? outstanding : 0;
    const shares = body.shares.map((share) => ({
      memberId: share.memberId,
      amount: Math.round(share.amount),
    }));
    const distributed = shares.reduce((sum, share) => sum + share.amount, 0);
    const carryOut = body.carryOver ? fund - distributed : 0;

    const check = validateBonusDistribution(fund, shares, { allowRemainder: Boolean(body.carryOver) });
    if (!check.ok) throw new AppError(check.reason, "VALIDATION_ERROR", 400);

    const payoutId = await ctx.prisma.$transaction(async (tx) => {
      const inner = prismaExecutor(tx as never);

      const created = await inner.query<{ id: string }>(
        `INSERT INTO bonus_payouts (
           id, server_id, fund_amount, carry_out_amount, carry_in_amount,
           comment, period_from, period_to, created_by_id
         )
         VALUES (gen_random_uuid(), $1, $2::numeric, $3::numeric, $4::numeric, $5, $6, $7, $8)
         RETURNING id`,
        [
          serverId,
          fromCents(fund),
          fromCents(Math.max(0, carryOut)),
          fromCents(Math.max(0, carryIn)),
          body.comment ?? null,
          body.periodFrom ?? null,
          body.periodTo ?? null,
          request.currentUser!.userId,
        ],
      );

      const id = created[0]!.id;

      for (const share of shares) {
        await inner.query(
          `INSERT INTO bonus_shares (
             id, payout_id, member_id, amount,
             member_nickname, member_passport, position_name
           )
           SELECT gen_random_uuid(), $1, m.id, $3::numeric,
                  COALESCE(m.display_name, u.username),
                  m.passport_number,
                  (SELECT p.name
                     FROM position_members pm
                     JOIN positions p ON p.id = pm.position_id
                    WHERE pm.member_id = m.id AND pm.removed_at IS NULL AND p.deleted_at IS NULL
                    ORDER BY p.sort_order ASC
                    LIMIT 1)
             FROM server_members m
             JOIN users u ON u.id = m.user_id
            WHERE m.id = $2`,
          [id, share.memberId, fromCents(share.amount)],
        );

        await inner.query(
          `INSERT INTO financial_operations (
             id, server_id, type, member_id,
             amount_total, amount_organization, amount_employee, organization_percent,
             idempotency_key, source, bonus_payout_id, comment, created_by_id,
             occurred_at, created_at, updated_at
           )
           VALUES (gen_random_uuid(), $1, 'BONUS', $2,
                   $3::numeric, 0, $3::numeric, 0,
                   $4, 'panel', $5, $6, $7, NOW(), NOW(), NOW())
           ON CONFLICT (server_id, idempotency_key) DO NOTHING`,
          [
            serverId,
            share.memberId,
            fromCents(share.amount),
            `bonus:${id}:${share.memberId}`,
            id,
            body.comment ?? null,
            request.currentUser!.userId,
          ],
        );
      }

      return id;
    });

    await audit(ctx, request, {
      serverId,
      action: "ECONOMY_BONUS_PAID",
      entity: "bonus_payout",
      entityId: payoutId,
      summary: await (async () => {
        const people = await sql.query<{ id: string; name: string }>(
          `SELECT m.id, COALESCE(m.display_name, u.global_name, u.username) AS name
             FROM server_members m JOIN users u ON u.id = m.user_id WHERE m.id = ANY($1::uuid[])`,
          [shares.map((share) => share.memberId)],
        );
        const nameOf = new Map(people.map((p) => [p.id, p.name]));
        const list = shares.map((share) => `${nameOf.get(share.memberId) ?? "сотрудник"} — ${money(share.amount)}`).join(", ");
        const carry =
          carryOut > 0 ? `; на следующую неделю перенесено ${money(carryOut)}` : "";
        const fromPast = carryIn > 0 ? `; учтён остаток прошлых недель ${money(carryIn)}` : "";
        return `Составлен список на премии: фонд ${money(fund)}${fromPast}${body.comment ? ` («${body.comment}»)` : ""}; ${list}${carry}`;
      })(),
      after: { fundAmount: fund, carryOutAmount: Math.max(0, carryOut), carryInAmount: Math.max(0, carryIn), shares: shares.length, comment: body.comment ?? null },
    });

    return { ok: true, id: payoutId };
  });
}
