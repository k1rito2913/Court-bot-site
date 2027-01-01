import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { SCOPES, type Guards } from "../middleware/rbac";

const KINDS = {
  rehabilitation: {
    table: "legal_rehabilitations",
    type: "LEGAL_REHABILITATION",
    keyPrefix: "rehab",
    column: "rehabilitation_id",
    subject: "subject_nickname",
    entity: "legal_rehabilitation",
    title: "Юридическая реабилитация",
  },
  parole: {
    table: "paroles",
    type: "PAROLE",
    keyPrefix: "parole",
    column: "parole_id",
    subject: "subject_nickname",
    entity: "parole",
    title: "УДО",
  },
} as const;

type Kind = keyof typeof KINDS;

const money = (cents: number) => `$${(cents / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}`;

function describeSubmission(who: { employee: string | null; subject: string | null }): string {
  const parts = [who.subject ? `по ${who.subject}` : "", who.employee ? `сотрудник ${who.employee}` : ""].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

const kindSchema = z.enum(["rehabilitation", "parole"]);

const amountSchema = z.object({
  amount: z.number().int().positive().max(1_000_000_00),
  comment: z.string().max(500).optional(),
});

interface SubmissionRow {
  id: string;
  amount: string;
  currency: string;
  employeeNickname: string;
  subjectNickname: string;
  subjectPassport: string | null;
  documentUrl: string | null;
  submittedByDiscordId: string | null;
  discordThreadId: string | null;
  discordMessageId: string | null;
  createdAt: Date;
  updatedAt: Date;
  operationId: string | null;
  operationStatus: string | null;
}

export function registerSubmissionRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: Guards,
): void {
  const list = async (serverId: string, kind: Kind): Promise<SubmissionRow[]> => {
    const meta = KINDS[kind];

    return ctx.prisma.$queryRawUnsafe<SubmissionRow[]>(
      `SELECT s.id,
              s.amount::text          AS "amount",
              s.currency,
              s.employee_nickname     AS "employeeNickname",
              s.${meta.subject}       AS "subjectNickname",
              s.subject_passport      AS "subjectPassport",
              s.document_url          AS "documentUrl",
              s.submitted_by_discord_id AS "submittedByDiscordId",
              s.discord_thread_id     AS "discordThreadId",
              s.discord_message_id    AS "discordMessageId",
              s.created_at            AS "createdAt",
              s.updated_at            AS "updatedAt",
              op.id                   AS "operationId",
              op.status::text         AS "operationStatus"
         FROM ${meta.table} s
         LEFT JOIN LATERAL (
              SELECT id, status
                FROM financial_operations
               WHERE ${meta.column} = s.id AND status = 'POSTED'
               ORDER BY created_at DESC
               LIMIT 1
         ) op ON TRUE
        WHERE s.server_id = $1 AND s.deleted_at IS NULL
        ORDER BY s.created_at DESC
        LIMIT 200`,
      serverId,
    );
  };

  app.get(
    "/api/servers/:serverId/submissions/:kind",
    { preHandler: guards.requireServerAccess(SCOPES.economyView) },
    async (request) => {
      const kind = kindSchema.parse((request.params as { kind: string }).kind);
      return { items: await list(request.serverId!, kind) };
    },
  );

  // История правок заявки.
  app.get(
    "/api/servers/:serverId/submissions/:kind/:id/history",
    { preHandler: guards.requireServerAccess(SCOPES.economyView) },
    async (request) => {
      const { kind, id } = request.params as { kind: string; id: string };
      const meta = KINDS[kindSchema.parse(kind)];

      const items = await ctx.prisma.auditLog.findMany({
        where: { serverId: request.serverId!, entity: meta.entity, entityId: id },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          action: true,
          summary: true,
          before: true,
          after: true,
          createdAt: true,
          actor: { select: { username: true } },
        },
      });

      return { items };
    },
  );

  app.patch(
    "/api/servers/:serverId/submissions/:kind/:id",
    { preHandler: guards.requireServerAccess(SCOPES.economyManage) },
    async (request, reply) => {
      const { kind, id } = request.params as { kind: string; id: string };
      const meta = KINDS[kindSchema.parse(kind)];
      const body = amountSchema.parse(request.body);
      const serverId = request.serverId!;

      const changed = await ctx.prisma.$transaction(async (tx) => {
        const [current] = await tx.$queryRawUnsafe<{ amount: string; memberId: string; employee: string | null; subject: string | null }[]>(
          `SELECT amount::text AS "amount", member_id AS "memberId",
                  employee_nickname AS "employee", ${meta.subject} AS "subject"
             FROM ${meta.table}
            WHERE id = $1 AND server_id = $2 AND deleted_at IS NULL
            FOR UPDATE`,
          id,
          serverId,
        );
        if (!current) return null;

        const previous = Math.round(Number(current.amount) * 100);
        const who = { employee: current.employee, subject: current.subject };
        if (previous === body.amount) return { previous, who, unchanged: true as const };

        await tx.$executeRawUnsafe(
          `UPDATE ${meta.table} SET amount = $1, updated_at = NOW() WHERE id = $2`,
          body.amount / 100,
          id,
        );

        await reaccrue(tx, {
          serverId,
          meta,
          submissionId: id,
          memberId: current.memberId,
          amount: body.amount,
          actorUserId: request.currentUser!.userId,
          reason: body.comment ?? "Сумма исправлена через панель",
        });

        return { previous, who, unchanged: false as const };
      });

      if (!changed) {
        return reply.code(404).send({ error: "NOT_FOUND", message: "Заявка не найдена" });
      }

      if (!changed.unchanged) {
        request.auditWritten = true;
        await ctx.prisma.auditLog.create({
          data: {
            serverId,
            actorId: request.currentUser!.userId,
            action: "submission.amount.update",
            entity: meta.entity,
            entityId: id,
            summary: `${meta.title}${describeSubmission(changed.who)}: сумма изменена с ${money(changed.previous)} на ${money(body.amount)}${
              body.comment ? ` — «${body.comment}»` : ""
            }`,
            before: { amount: changed.previous },
            after: { amount: body.amount, comment: body.comment ?? null },
            ipAddress: request.ip,
          },
        });
      }

      return { ok: true, amount: body.amount };
    },
  );

  app.delete(
    "/api/servers/:serverId/submissions/:kind/:id",
    { preHandler: guards.requireServerAccess(SCOPES.economyManage) },
    async (request, reply) => {
      const { kind, id } = request.params as { kind: string; id: string };
      const meta = KINDS[kindSchema.parse(kind)];
      const serverId = request.serverId!;

      const [info] = await ctx.prisma.$queryRawUnsafe<{ amount: string; employee: string | null; subject: string | null }[]>(
        `SELECT amount::text AS "amount", employee_nickname AS "employee", ${meta.subject} AS "subject"
           FROM ${meta.table} WHERE id = $1 AND server_id = $2`,
        id,
        serverId,
      );
      const removed = await ctx.prisma.$transaction(async (tx) => {
        const affected = await tx.$executeRawUnsafe(
          `UPDATE ${meta.table} SET deleted_at = NOW(), updated_at = NOW()
            WHERE id = $1 AND server_id = $2 AND deleted_at IS NULL`,
          id,
          serverId,
        );
        if (affected === 0) return false;

        await reverseActive(tx, {
          serverId,
          meta,
          submissionId: id,
          actorUserId: request.currentUser!.userId,
          reason: "Заявка снята с учёта через панель",
        });

        return true;
      });

      if (!removed) {
        return reply.code(404).send({ error: "NOT_FOUND", message: "Заявка не найдена" });
      }

      request.auditWritten = true;
      await ctx.prisma.auditLog.create({
        data: {
          serverId,
          actorId: request.currentUser!.userId,
          action: "submission.delete",
          entity: meta.entity,
          entityId: id,
          summary: `${meta.title}${info ? describeSubmission(info) : ""}: заявка снята с учёта${
            info ? `, сумма ${money(Math.round(Number(info.amount) * 100))} больше не учитывается` : ""
          }`,
          ipAddress: request.ip,
        },
      });

      return { ok: true };
    },
  );
}

type Meta = (typeof KINDS)[Kind];

interface Tx {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
}

async function reverseActive(
  tx: Tx,
  input: { serverId: string; meta: Meta; submissionId: string; actorUserId: string; reason: string },
): Promise<void> {
  await tx.$executeRawUnsafe(
    `UPDATE financial_operations
        SET status = 'REVERSED',
            reversed_at = NOW(),
            reversed_by_id = $1,
            reversed_reason = $2,
            updated_at = NOW()
      WHERE server_id = $3 AND ${input.meta.column} = $4 AND status = 'POSTED'`,
    input.actorUserId,
    input.reason,
    input.serverId,
    input.submissionId,
  );
}

// Пересчёт начисления.
async function reaccrue(
  tx: Tx,
  input: {
    serverId: string;
    meta: Meta;
    submissionId: string;
    memberId: string;
    amount: number;
    actorUserId: string;
    reason: string;
  },
): Promise<void> {
  await reverseActive(tx, input);

  const [settings] = await tx.$queryRawUnsafe<{ percent: string }[]>(
    `SELECT organization_percent::text AS "percent" FROM economy_settings WHERE server_id = $1`,
    input.serverId,
  );

  const percent = settings ? Number(settings.percent) : 0;
  const organization = Math.round((input.amount * percent) / 100);
  const employee = input.amount - organization;

  const [counted] = await tx.$queryRawUnsafe<{ revision: number }[]>(
    `SELECT COUNT(*)::int AS "revision" FROM financial_operations
      WHERE server_id = $1 AND ${input.meta.column} = $2`,
    input.serverId,
    input.submissionId,
  );

  const revision = counted?.revision ?? 0;

  await tx.$executeRawUnsafe(
    `INSERT INTO financial_operations
       (id, server_id, type, status, member_id, amount_total, amount_organization,
        amount_employee, organization_percent, currency, source, idempotency_key,
        ${input.meta.column}, comment, created_by_id, occurred_at, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2::"FinancialOperationType", 'POSTED', $3, $4, $5,
             $6, $7, 'USD', 'panel', $8, $9, $10, $11, NOW(), NOW(), NOW())`,
    input.serverId,
    input.meta.type,
    input.memberId,
    input.amount / 100,
    organization / 100,
    employee / 100,
    percent,
    `${input.meta.keyPrefix}:${input.submissionId}:r${revision}`,
    input.submissionId,
    input.reason,
    input.actorUserId,
  );
}
