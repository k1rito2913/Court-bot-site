import type {
  AssigneeRecord,
  CaseRecord,
  CaseRepository,
  CreateCaseInput,
  CreateDeadlineInput,
  CreateEventInput,
  CreateMessageInput,
  DeadlineRecord,
  DeadlineRepository,
  DeadlineSweepQuery,
  EnqueueNotificationInput,
  EventRecord,
  EventRepository,
  MemberDirectory,
  MessageRecord,
  MessageRepository,
  NotificationOutbox,
  NotificationRepository,
  PendingNotificationRecord,
  CaseCardRepository,
  CaseInfoRepository,
  CaseCardView,
  ParserConfigRepository,
  ParserConfigRecord,
  ChannelBindingRepository,
  ChannelBindingRecord,
  WorkloadRepository,
  WorkloadEntry,
  StaffBoardRepository,
  StaffPositionView,
  RoleBindingRepository,
  StaleRepository,
  StaleCase,
  ParserRunRepository,
  UpsertResult,
  CaseParty,
  PartySide,
} from "@court/core";
import type { PrismaClient } from "./generated/client";
import type { Prisma } from "./generated/client";
import { toJson } from "./json";
import { notifyOutbox } from "./outbox-signal";

export class PrismaCaseRepository implements CaseRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createIfAbsent(input: CreateCaseInput): Promise<UpsertResult<CaseRecord>> {
    return this.prisma.$transaction(async (tx) => {
      const where = {
        serverId_externalId: { serverId: input.serverId, externalId: input.externalId },
      };

      const existing = await tx.case.findUnique({ where });
      if (existing) return { record: toCaseRecord(existing), created: false };

      const result = await tx.case.createMany({
        data: [
          {
            serverId: input.serverId,
            parserConfigId: input.parserConfigId,
            externalId: input.externalId,
            url: input.url,
            title: input.title,
            authorExternalName: input.authorExternalName,
            sourceCreatedAt: input.sourceCreatedAt,
            lastActivityAt: input.lastActivityAt,
            repliesCount: input.repliesCount,
            statusId: input.statusId,
            processingState: "DISCOVERED",
            ...(input.listedAsCase === undefined ? {} : { listedAsCase: input.listedAsCase }),
          },
        ],
        skipDuplicates: true,
      });

      const row = await tx.case.findUnique({ where });
      if (!row) throw new Error(`Иск ${input.externalId} не найден сразу после вставки`);

      return { record: toCaseRecord(row), created: result.count === 1 };
    });
  }

  async findByExternalId(serverId: string, externalId: string): Promise<CaseRecord | null> {
    const row = await this.prisma.case.findUnique({
      where: { serverId_externalId: { serverId, externalId } },
    });
    return row ? toCaseRecord(row) : null;
  }

  async updateActivity(
    caseId: string,
    patch: Parameters<CaseRepository["updateActivity"]>[1],
  ): Promise<void> {
    const { lastJudgeReplyAt, ...rest } = patch;
    if (!lastJudgeReplyAt) {
      await this.prisma.case.update({ where: { id: caseId }, data: rest });
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.case.updateMany({
        where: {
          id: caseId,
          OR: [{ lastJudgeReplyAt: null }, { lastJudgeReplyAt: { lt: lastJudgeReplyAt } }],
        },
        data: { lastJudgeReplyAt },
      });
      if (Object.keys(rest).length > 0) {
        await tx.case.update({ where: { id: caseId }, data: rest });
      }
    });
  }

  async listActiveAssignees(caseId: string): Promise<AssigneeRecord[]> {
    const rows = await this.prisma.caseAssignment.findMany({
      where: { caseId, activeFlag: true },
      include: { member: true },
    });

    return rows.map((row) => ({
      memberId: row.memberId,
      role: row.role,
      displayName: row.member.displayName,
      forumUsername: row.member.forumUsername,
    }));
  }
}

export class PrismaMessageRepository implements MessageRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createIfAbsent(input: CreateMessageInput): Promise<UpsertResult<MessageRecord>> {
    const where = {
      caseId_externalId: { caseId: input.caseId, externalId: input.externalId },
    };

    const result = await this.prisma.caseMessage.createMany({
      data: [
        {
          caseId: input.caseId,
          externalId: input.externalId,
          url: input.url,
          authorExternalId: input.authorExternalId,
          authorExternalName: input.authorExternalName,
          authorMemberId: input.authorMemberId,
          documentTypeId: input.documentTypeId,
          content: input.content,
          hasAttachment: input.hasAttachment,
          attachments: toJson(input.attachments),
          postedAt: input.postedAt,
          pageNumber: input.pageNumber,
        },
      ],
      skipDuplicates: true,
    });

    const row = await this.prisma.caseMessage.findUnique({
      where,
      include: { documentType: { select: { key: true } } },
    });
    if (!row) throw new Error(`Сообщение ${input.externalId} не найдено после вставки`);

    return {
      record: {
        id: row.id,
        caseId: row.caseId,
        externalId: row.externalId,
        documentTypeKey: row.documentType?.key ?? input.documentTypeKey,
        authorMemberId: row.authorMemberId,
        postedAt: row.postedAt,
      },
      created: result.count === 1,
    };
  }
}

export class PrismaEventRepository implements EventRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createIfAbsent(input: CreateEventInput): Promise<UpsertResult<EventRecord>> {
    const where = {
      serverId_idempotencyKey: {
        serverId: input.serverId,
        idempotencyKey: input.idempotencyKey,
      },
    };

    const result = await this.prisma.caseEvent.createMany({
      data: [
        {
          serverId: input.serverId,
          caseId: input.caseId,
          type: input.type,
          idempotencyKey: input.idempotencyKey,
          payload: toJson(input.payload),
          actorUserId: input.actorUserId ?? null,
          sourceMessageId: input.sourceMessageId ?? null,
        },
      ],
      skipDuplicates: true,
    });

    const row = await this.prisma.caseEvent.findUnique({ where });
    if (!row) throw new Error(`Событие ${input.idempotencyKey} не найдено после вставки`);

    return {
      record: { id: row.id, type: row.type, idempotencyKey: row.idempotencyKey },
      created: result.count === 1,
    };
  }
}

export class PrismaDeadlineRepository implements DeadlineRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createIfAbsent(input: CreateDeadlineInput): Promise<UpsertResult<DeadlineRecord>> {
    const where = {
      caseId_triggerEventId_expectedAction: {
        caseId: input.caseId,
        triggerEventId: input.triggerEventId,
        expectedAction: input.expectedAction,
      },
    };

    const result = await this.prisma.deadline.createMany({
      data: [{ ...input, state: "PENDING" }],
      skipDuplicates: true,
    });

    const row = await this.prisma.deadline.findUnique({ where });
    if (!row) throw new Error("Дедлайн не найден после вставки");

    return { record: toDeadlineRecord(row), created: result.count === 1 };
  }

  async listOpenByCase(caseId: string): Promise<DeadlineRecord[]> {
    const rows = await this.prisma.deadline.findMany({
      where: { caseId, state: { in: ["PENDING", "OVERDUE"] } },
      orderBy: { startedAt: "asc" },
    });
    return rows.map(toDeadlineRecord);
  }

  async complete(deadlineId: string, completedAt: Date, byMessageId: string | null): Promise<void> {
    await this.prisma.deadline.update({
      where: { id: deadlineId },
      data: { state: "COMPLETED", completedAt, completedByMessageId: byMessageId },
    });
  }

  async cancel(deadlineId: string, reason: string): Promise<void> {
    await this.prisma.deadline.update({
      where: { id: deadlineId },
      data: { state: "CANCELLED", cancelReason: reason },
    });
  }

  async listDueForEscalation({ now, warnBefore, escalateBefore, limit, serverId }: DeadlineSweepQuery): Promise<DeadlineRecord[]> {
    const rows = await this.prisma.deadline.findMany({
      where: {
        state: { in: ["PENDING", "OVERDUE"] },
        // Уже обработанные сроки не должны занимать всю партию.
        OR: [
          { escalationLevel: { lt: 1 }, dueAt: { lte: warnBefore } },
          { escalationLevel: { lt: 2 }, dueAt: { lte: now } },
          { escalationLevel: { lt: 3 }, dueAt: { lte: escalateBefore } },
        ],
        ...(serverId ? { serverId } : {}),
      },
      orderBy: { dueAt: "asc" },
      take: limit,
    });
    return rows.map(toDeadlineRecord);
  }

  async markEscalated(deadlineId: string, level: number, at: Date): Promise<void> {
    await this.prisma.deadline.update({
      where: { id: deadlineId },
      data: {
        escalationLevel: level,
        notifiedAt: at,
        ...(level >= 2 ? { state: "OVERDUE" as const } : {}),
      },
    });
  }
}

export class PrismaNotificationOutbox implements NotificationOutbox {
  constructor(private readonly prisma: PrismaClient) {}

  async enqueue(input: EnqueueNotificationInput): Promise<{ enqueued: boolean }> {
    const result = await this.prisma.notification.createMany({
      data: [
        {
          serverId: input.serverId,
          eventType: input.eventType,
          dedupeKey: input.dedupeKey,
          payload: toJson(input.payload),
          status: "PENDING",
        },
      ],
      skipDuplicates: true,
    });

    if (result.count === 1) notifyOutbox(this.prisma);

    return { enqueued: result.count === 1 };
  }
}

export class PrismaMemberDirectory implements MemberDirectory {
  constructor(private readonly prisma: PrismaClient) {}

  async findByForumUsername(
    serverId: string,
    forumUsername: string,
  ): Promise<AssigneeRecord | null> {
    const row = await this.prisma.serverMember.findFirst({
      where: {
        serverId,
        isActive: true,
        forumUsername: { equals: forumUsername, mode: "insensitive" },
      },
    });

    if (!row) return null;
    return {
      memberId: row.id,
      role: "JUDGE",
      displayName: row.displayName,
      forumUsername: row.forumUsername,
    };
  }
}

export class PrismaParserRunRepository implements ParserRunRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async start(parserConfigId: string, isManual: boolean): Promise<{ id: string }> {
    const row = await this.prisma.parserRun.create({
      data: { parserConfigId, isManual, status: "RUNNING" },
      select: { id: true },
    });
    return row;
  }

  async claimQueued(limit: number): Promise<{ id: string; parserConfigId: string }[]> {
    const rows = await this.prisma.$queryRaw<{ id: string; parser_config_id: string }[]>`
      WITH candidate AS (
        SELECT id FROM parser_runs
        WHERE status = 'QUEUED'
        ORDER BY started_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${limit}
      )
      UPDATE parser_runs r
      SET status = 'RUNNING'
      FROM candidate c
      WHERE r.id = c.id
      RETURNING r.id, r.parser_config_id
    `;

    return rows.map((row) => ({ id: row.id, parserConfigId: row.parser_config_id }));
  }

  async finish(
    runId: string,
    result: Parameters<ParserRunRepository["finish"]>[1],
  ): Promise<void> {
    const run = await this.prisma.parserRun.findUnique({
      where: { id: runId },
      select: { startedAt: true, parserConfigId: true },
    });
    if (!run) return;

    const finishedAt = new Date();

    await this.prisma.$transaction([
      this.prisma.parserRun.update({
        where: { id: runId },
        data: {
          ...result,
          finishedAt,
          durationMs: finishedAt.getTime() - run.startedAt.getTime(),
        },
      }),
      this.prisma.parserConfig.update({
        where: { id: run.parserConfigId },
        data:
          result.status === "FAILED"
            ? {
                lastRunAt: finishedAt,
                lastErrorAt: finishedAt,
                lastError: result.errorText?.slice(0, 2_000) ?? null,
                consecutiveFailures: { increment: 1 },
              }
            : {
                lastRunAt: finishedAt,
                lastSuccessAt: finishedAt,
                consecutiveFailures: 0,
              },
      }),
    ]);
  }
}

type CaseRow = {
  id: string;
  serverId: string;
  externalId: string;
  url: string;
  title: string;
  statusId: string | null;
  lastSeenMessageExternalId: string | null;
  lastActivityAt: Date | null;
  processingState: CaseRecord["processingState"];
};

const toCaseRecord = (row: CaseRow): CaseRecord => ({
  id: row.id,
  serverId: row.serverId,
  externalId: row.externalId,
  url: row.url,
  title: row.title,
  statusId: row.statusId,
  lastSeenMessageExternalId: row.lastSeenMessageExternalId,
  lastActivityAt: row.lastActivityAt,
  processingState: row.processingState,
});

type DeadlineRow = {
  id: string;
  caseId: string;
  responsibleMemberId: string | null;
  expectedAction: string;
  startedAt: Date;
  dueAt: Date;
  state: DeadlineRecord["state"];
  escalationLevel: number;
};

const toDeadlineRecord = (row: DeadlineRow): DeadlineRecord => ({
  id: row.id,
  caseId: row.caseId,
  responsibleMemberId: row.responsibleMemberId,
  expectedAction: row.expectedAction,
  startedAt: row.startedAt,
  dueAt: row.dueAt,
  state: row.state,
  escalationLevel: row.escalationLevel,
});

export class PrismaNotificationRepository
  extends PrismaNotificationOutbox
  implements NotificationRepository
{
  private static readonly CLAIM_WINDOW_SECONDS = 60;

  constructor(private readonly db: PrismaClient) {
    super(db);
  }

  // Захват партии уведомлений.
  async claimPending(limit: number, now: Date): Promise<PendingNotificationRecord[]> {
    const hideUntil = new Date(
      now.getTime() + PrismaNotificationRepository.CLAIM_WINDOW_SECONDS * 1_000,
    );

    // Пока уведомление ждало канала или повторной доставки, срок могли
    // закрыть, а по обращению мог появиться новый ответ судьи.
    const claimed = await this.db.$queryRaw<
      {
        id: string;
        server_id: string;
        event_type: string;
        dedupe_key: string;
        skip_reason: string | null;
        payload: unknown;
        attempts: number;
      }[]
    >`
      WITH candidate AS (
        SELECT id FROM notifications
        WHERE status = 'PENDING' AND scheduled_for <= ${now}
        ORDER BY scheduled_for ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${limit}
      )
      UPDATE notifications n
      SET status = 'PROCESSING',
          attempts = n.attempts + 1,
          processing_at = ${now},
          scheduled_for = ${hideUntil},
          updated_at = ${now}
      FROM candidate c
      WHERE n.id = c.id
        AND n.status = 'PENDING' 
      RETURNING n.id, n.server_id, n.event_type, n.dedupe_key, n.payload, n.attempts,
        CASE
          WHEN n.event_type = 'DEADLINE_SOON' AND NOT EXISTS (
            SELECT 1 FROM deadlines d
            WHERE d.id = (n.payload->>'deadlineId')::uuid AND d.server_id = n.server_id
              AND d.state = 'PENDING' AND d.due_at > ${now}
          ) THEN 'Срок ответа уже закрыт или истёк'
          WHEN n.event_type = 'CASE_STALE' AND EXISTS (
            SELECT 1 FROM cases c
            WHERE c.id = (n.payload->>'caseId')::uuid AND c.server_id = n.server_id
              AND (GREATEST(c.last_judge_reply_at, c.status_changed_at) >
                     COALESCE((n.payload->>'idleSince')::timestamp, n.created_at)
                   OR c.archived_at IS NOT NULL OR c.reminders_muted_until > ${now})
          ) THEN 'Напоминание о простое больше не актуально'
        END AS skip_reason
    `;

    if (claimed.length === 0) return [];

    const settings = await this.db.notificationSetting.findMany({
      where: {
        OR: claimed.map((row) => ({ serverId: row.server_id, eventType: row.event_type })),
      },
    });

    const byKey = new Map(settings.map((s) => [`${s.serverId}:${s.eventType}`, s]));

    return claimed.map((row) => {
      const setting = byKey.get(`${row.server_id}:${row.event_type}`);
      const mentions = Array.isArray(setting?.mentions) ? setting.mentions : [];

      return {
        id: row.id,
        serverId: row.server_id,
        eventType: row.event_type,
        dedupeKey: row.dedupe_key,
        skipReason: row.skip_reason,
        payload: (row.payload ?? {}) as Record<string, unknown>,
        attempts: row.attempts,
        channelId: setting?.channelId ?? null,
        channelKind: setting?.channelKind ?? "TEXT",
        isEnabled: setting?.isEnabled ?? true,
        mentions: mentions.map(formatMention).filter((m): m is string => m !== null),
        webhookUrl: setting?.webhookUrl ?? null,
        text: setting?.text ?? null,
      };
    });
  }

  // Переходы только из PROCESSING.
  async markSent(
    id: string,
    discordMessageId: string | null,
    channelId?: string | null,
  ): Promise<void> {
    await this.finish(id, {
      status: "SENT",
      sentAt: new Date(),
      discordMessageId,
      ...(channelId !== undefined ? { channelId } : {}),
      lastError: null,
    });
  }

  async markFailed(id: string, error: string, retryAt: Date | null): Promise<void> {
    await this.finish(id, {
      status: retryAt ? "PENDING" : "FAILED",
      lastError: error.slice(0, 2_000),
      ...(retryAt ? { scheduledFor: retryAt } : { failedAt: new Date() }),
    });
  }

  async markSkipped(id: string, reason: string): Promise<void> {
    await this.finish(id, { status: "SKIPPED", lastError: reason.slice(0, 500) });
  }

  // Ожидание канала не тратит попытку.
  async markAwaitingChannel(id: string, reason: string): Promise<void> {
    await this.finish(id, { status: "AWAITING_CHANNEL", lastError: reason.slice(0, 500), attempts: { decrement: 1 } });
  }

  private async finish(id: string, data: Prisma.NotificationUpdateManyMutationInput): Promise<void> {
    await this.db.notification.updateMany({ where: { id, status: "PROCESSING" }, data });
  }

  // Возврат зависших.
  async reapStale(
    now: Date,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<{ requeued: number; deadLettered: number }> {
    const staleBefore = new Date(now.getTime() - leaseMs);
    const where = {
      status: "PROCESSING" as const,
      processingAt: { lt: staleBefore },
    };

    const dead = await this.db.notification.updateMany({
      where: { ...where, attempts: { gte: maxAttempts } },
      data: {
        status: "FAILED",
        failedAt: now,
        lastError:
          "Результат неизвестен: воркер не записал итог отправки. " +
          "Сообщение могло быть доставлено — проверьте канал перед повтором.",
      },
    });

    const requeued = await this.db.notification.updateMany({
      where,
      data: { status: "PENDING", scheduledFor: now, processingAt: null },
    });

    return { requeued: requeued.count, deadLettered: dead.count };
  }
}

export function formatMention(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const [kind, id] = raw.split(":");
  if (!id) return null;
  if (kind === "role") return `<@&${id}>`;
  if (kind === "user") return `<@${id}>`;
  return null;
}

export class PrismaCaseCardRepository implements CaseCardRepository, CaseInfoRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async getCard(caseId: string): Promise<CaseCardView | null> {
    return this.load({ id: caseId });
  }

  async rememberAssignmentMessage(
    caseId: string,
    channelId: string,
    messageId: string,
  ): Promise<void> {
    await this.prisma.case.update({
      where: { id: caseId },
      data: { assignmentChannelId: channelId, assignmentMessageId: messageId },
    });
  }

  async forgetAssignmentMessage(caseId: string): Promise<void> {
    await this.prisma.case.update({
      where: { id: caseId },
      data: { assignmentChannelId: null, assignmentMessageId: null },
    });
  }

  async hasQueuedAssignment(caseId: string): Promise<boolean> {
    const queued = await this.prisma.notification.findFirst({
      where: {
        eventType: "JUDGE_ASSIGNED",
        status: { in: ["PENDING", "PROCESSING"] },
        createdAt: { gte: new Date(Date.now() - 10 * 60_000) },
        payload: { path: ["caseId"], equals: caseId },
      },
      select: { id: true },
    });
    return queued !== null;
  }

  async getCaseInfo(caseId: string) {
    const row = await this.prisma.case.findUnique({
      where: { id: caseId },
      select: {
        serverId: true,
        title: true,
        url: true,
        authorExternalName: true,
        sourceCreatedAt: true,
        messages: { orderBy: { postedAt: "asc" }, take: 1, select: { authorExternalName: true, postedAt: true } },
        assignmentChannelId: true,
        assignmentMessageId: true,
        isCollegial: true,
        hearingAt: true,
        hearingPlace: true,
        hearingIsOpen: true,
        hearingCardChannelId: true,
        hearingCardMessageId: true,
        hearingNoticeChannelId: true,
        hearingNoticeMessageId: true,
        status: { select: { name: true, isDefault: true, isTerminal: true, statKind: true } },
        participants: {
          where: { side: { in: ["PLAINTIFF", "PROSECUTOR", "DEFENDANT"] } },
          orderBy: { createdAt: "asc" },
          select: { side: true, externalName: true, discordUserId: true },
        },
        assignments: {
          where: { activeFlag: true },
          orderBy: { assignedAt: "asc" },
          select: {
            role: true,
            isPresiding: true,
            assignedAt: true,
            member: {
              select: {
                displayName: true,
                user: { select: { discordUserId: true, username: true, globalName: true } },
              },
            },
          },
        },
      },
    });

    if (!row) return null;

    const name = (a: (typeof row.assignments)[number]): string =>
      a.member.displayName ?? a.member.user.globalName ?? a.member.user.username;

    const judges = row.assignments.filter((a) => a.role === "JUDGE");

    const presiding = judges.find((a) => a.isPresiding) ?? judges[0] ?? null;
    const panel = judges.filter((a) => a !== presiding);
    const secretaries = row.assignments.filter((a) => a.role === "SECRETARY");

    const parties = (side: PartySide) =>
      row.participants
        .filter((p) => p.side === side)
        .map((p) => ({ displayName: p.externalName, discordUserId: p.discordUserId }));

    return {
      serverId: row.serverId,
      caseTitle: row.title,
      caseUrl: row.url,
      authorName: row.authorExternalName ?? firstPostAuthor(row.messages[0]?.authorExternalName),
      postedAt: row.sourceCreatedAt ?? row.messages[0]?.postedAt ?? null,
      assignmentChannelId: row.assignmentChannelId,
      assignmentMessageId: row.assignmentMessageId,
      presidingJudgeDiscordId: presiding?.member.user.discordUserId ?? null,
      presidingJudgeName: presiding ? name(presiding) : null,
      assignedAt: presiding?.assignedAt ?? null,
      statusName: row.status?.name ?? null,
      statusState: row.status
        ? { isDefault: row.status.isDefault, isTerminal: row.status.isTerminal, statKind: row.status.statKind }
        : null,
      isCollegial: panel.length > 0,
      panelJudges: panel.map((a) => ({
        discordUserId: a.member.user.discordUserId,
        displayName: name(a),
      })),
      secretaries: secretaries.map((a) => ({
        discordUserId: a.member.user.discordUserId,
        displayName: name(a),
      })),
      hearingAt: row.hearingAt,
      hearingPlace: row.hearingPlace,
      hearingIsOpen: row.hearingIsOpen,
      hearingCard:
        row.hearingCardChannelId && row.hearingCardMessageId
          ? { channelId: row.hearingCardChannelId, messageId: row.hearingCardMessageId }
          : null,
      hearingNotice:
        row.hearingNoticeChannelId && row.hearingNoticeMessageId
          ? { channelId: row.hearingNoticeChannelId, messageId: row.hearingNoticeMessageId }
          : null,
      parties: {
        PLAINTIFF: parties("PLAINTIFF"),
        PROSECUTOR: parties("PROSECUTOR"),
        DEFENDANT: parties("DEFENDANT"),
      },
    };
  }

  async rememberHearingMessages(
    caseId: string,
    messages: {
      card?: { channelId: string; messageId: string } | null;
      notice?: { channelId: string; messageId: string } | null;
    },
  ): Promise<void> {
    await this.prisma.case.update({
      where: { id: caseId },
      data: {
        ...(messages.card !== undefined
          ? {
              hearingCardChannelId: messages.card?.channelId ?? null,
              hearingCardMessageId: messages.card?.messageId ?? null,
            }
          : {}),
        ...(messages.notice !== undefined
          ? {
              hearingNoticeChannelId: messages.notice?.channelId ?? null,
              hearingNoticeMessageId: messages.notice?.messageId ?? null,
            }
          : {}),
      },
    });
  }

  async saveParties(
    caseId: string,
    parties: Partial<Record<PartySide, CaseParty[]>>,
  ): Promise<void> {
    for (const [side, values] of Object.entries(parties) as [PartySide, CaseParty[]][]) {
      await this.prisma.$transaction(async (tx) => {
        await tx.caseParticipant.deleteMany({ where: { caseId, side } });

        const rows = [
          ...new Map(
            values
              .filter((value) => value.displayName.trim())
              .map((value) => [
                value.displayName.trim(),
                {
                  caseId,
                  side,
                  externalName: value.displayName.trim(),
                  discordUserId: value.discordUserId?.trim() || null,
                },
              ]),
          ).values(),
        ];

        if (rows.length > 0) await tx.caseParticipant.createMany({ data: rows });
      });
    }
  }

  async suppressCard(caseId: string): Promise<void> {
    await this.prisma.case.update({
      where: { id: caseId },
      data: { cardSuppressed: true, embedChannelId: null, embedMessageId: null },
    });
  }

  async rememberEmbed(caseId: string, channelId: string, messageId: string): Promise<void> {
    await this.prisma.case.update({
      where: { id: caseId },
      data: { embedChannelId: channelId, embedMessageId: messageId, cardSuppressed: false },
    });
  }

  async forgetEmbedByMessage(messageId: string): Promise<{ caseId: string } | null> {
    const row = await this.prisma.case.findFirst({
      where: { embedMessageId: messageId },
      select: { id: true },
    });
    if (!row) return null;

    await this.prisma.case.update({
      where: { id: row.id },
      data: { embedMessageId: null },
    });

    return { caseId: row.id };
  }

  async resolveServerId(caseId: string): Promise<string | null> {
    const row = await this.prisma.case.findUnique({
      where: { id: caseId },
      select: { serverId: true },
    });
    return row?.serverId ?? null;
  }

  private async load(where: { id: string }): Promise<CaseCardView | null> {
    const row = await this.prisma.case.findUnique({
      where,
      include: {
        status: true,
        assignments: {
          where: { activeFlag: true },
          orderBy: { assignedAt: "asc" },
          include: { member: { include: { user: true } } },
        },
      },
    });

    if (!row) return null;

    return {
      id: row.id,
      serverId: row.serverId,
      title: row.title,
      url: row.url,
      statusName: row.status?.name ?? null,
      statusColor: row.status?.color ?? null,
      assignees: row.assignments.map((a) => ({
        discordUserId: a.member.user.discordUserId,
        displayName: a.member.displayName ?? a.member.user.globalName,
        role: a.role,
      })),
      embedChannelId: row.embedChannelId,
      embedMessageId: row.embedMessageId,
      cardSuppressed: row.cardSuppressed,
    };
  }
}

export class PrismaChannelBindingRepository implements ChannelBindingRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async get(serverId: string, key: string): Promise<ChannelBindingRecord | null> {
    const row = await this.prisma.channelBinding.findUnique({
      where: { serverId_key: { serverId, key } },
    });
    return row ? { key: row.key, channelId: row.channelId, webhookUrl: row.webhookUrl, messageId: row.messageId } : null;
  }

  async list(serverId: string): Promise<ChannelBindingRecord[]> {
    const rows = await this.prisma.channelBinding.findMany({ where: { serverId } });
    return rows.map((row) => ({ key: row.key, channelId: row.channelId, webhookUrl: row.webhookUrl, messageId: row.messageId }));
  }

  async set(serverId: string, key: string, channelId: string): Promise<void> {
    const existing = await this.get(serverId, key);

    await this.prisma.channelBinding.upsert({
      where: { serverId_key: { serverId, key } },
      update: { channelId, webhookUrl: null, ...(existing?.channelId === channelId ? {} : { messageId: null }) },
      create: { serverId, key, channelId },
    });
  }

  // Привязка через вебхук: канал бота не нужен, прежнее сообщение забываем.
  async setWebhook(serverId: string, key: string, webhookUrl: string): Promise<void> {
    await this.prisma.channelBinding.upsert({
      where: { serverId_key: { serverId, key } },
      update: { channelId: null, webhookUrl, messageId: null },
      create: { serverId, key, channelId: null, webhookUrl },
    });
  }

  async rememberMessage(serverId: string, key: string, messageId: string | null): Promise<void> {
    await this.prisma.channelBinding.updateMany({ where: { serverId, key }, data: { messageId } });
  }

  async remove(serverId: string, key: string): Promise<void> {
    await this.prisma.channelBinding.deleteMany({ where: { serverId, key } });
  }
}

export class PrismaStaffBoardRepository implements StaffBoardRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listPositions(serverId: string): Promise<StaffPositionView[]> {
    const rows = await this.prisma.position.findMany({
      where: { serverId, deletedAt: null, isActive: true },
      orderBy: { sortOrder: "asc" },
      include: {
        members: {
          where: { removedAt: null, member: { isActive: true } },
          orderBy: { sortOrder: "asc" },
          include: { member: { include: { user: true } } },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      sortOrder: row.sortOrder,
      displayOptions: (row.displayOptions ?? {}) as StaffPositionView["displayOptions"],
      members: row.members.map((pm) => ({
        memberId: pm.memberId,
        discordUserId: pm.member.user.discordUserId,
        displayName: pm.member.displayName ?? pm.member.user.globalName,
      })),
    }));
  }
}

export class PrismaWorkloadRepository implements WorkloadRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listActive(serverId: string): Promise<WorkloadEntry[]> {
    const assignments = await this.prisma.caseAssignment.findMany({
      where: {
        activeFlag: true,
        case: {
          serverId,
          archivedAt: null,
          OR: [{ status: null }, { status: { isTerminal: false } }],
        },
      },
      include: {
        case: { include: { status: true } },
        member: {
          include: {
            user: true,
            positionMembers: {
              where: { removedAt: null, position: { deletedAt: null } },
              include: { position: true },
              orderBy: { position: { sortOrder: "asc" } },
              take: 1,
            },
          },
        },
      },
      orderBy: { case: { discoveredAt: "asc" } },
    });

    const byMember = new Map<string, WorkloadEntry>();

    for (const row of assignments) {
      const position = row.member.positionMembers[0]?.position ?? null;

      const entry = byMember.get(row.memberId) ?? {
        memberId: row.memberId,
        discordUserId: row.member.user.discordUserId,
        displayName:
          row.member.displayName ?? row.member.user.globalName ?? row.member.user.username,
        positionName: position?.name ?? null,
        positionOrder: position?.sortOrder ?? Number.MAX_SAFE_INTEGER,
        cases: [],
      };

      entry.cases.push({
        caseId: row.case.id,
        label: row.case.title,
        url: row.case.url,
        statusName: row.case.status?.name ?? null,
        isOverdue: row.case.isOverdue,
      });

      byMember.set(row.memberId, entry);
    }

    return [...byMember.values()].sort(
      (a, b) => a.positionOrder - b.positionOrder || a.displayName.localeCompare(b.displayName, "ru"),
    );
  }
}

export class PrismaParserConfigRepository implements ParserConfigRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listEnabled(): Promise<ParserConfigRecord[]> {
    const rows = await this.prisma.parserConfig.findMany({
      where: { isEnabled: true, server: { deletedAt: null, isActive: true } },
      include: {
        server: {
          select: {
            defaultDeadlineHours: true,
            caseStatuses: { where: { isDefault: true }, select: { id: true }, take: 1 },
          },
        },
      },
    });
    return rows.map(toParserConfigRecord);
  }

  async getById(id: string): Promise<ParserConfigRecord | null> {
    const row = await this.prisma.parserConfig.findUnique({
      where: { id },
      include: {
        server: {
          select: {
            defaultDeadlineHours: true,
            caseStatuses: { where: { isDefault: true }, select: { id: true }, take: 1 },
          },
        },
      },
    });
    return row ? toParserConfigRecord(row) : null;
  }
}

type ParserConfigRow = {
  id: string;
  serverId: string;
  name: string;
  adapter: string;
  baseUrl: string;
  sectionUrl: string;
  intervalSeconds: number;
  isEnabled: boolean;
  selectors: unknown;
  maxPages: number;
  threadMaxPages: number;
  includeSticky: boolean;
  addToCases: boolean;
  requestTimeoutMs: number;
  userAgent: string | null;
  consecutiveFailures: number;
  notifyEnabled: boolean;
  notifyChannelId: string | null;
  notifyWebhookUrl: string | null;
  notifyText: string | null;
  forumChannelId: string | null;
  forumWebhookUrl: string | null;
  forumText: string | null;
  forumMentions: unknown;
  notifyMentions: unknown;
  displayName: string | null;
  server: { defaultDeadlineHours: number; caseStatuses: { id: string }[] };
};

const toParserConfigRecord = (row: ParserConfigRow): ParserConfigRecord => ({
  id: row.id,
  serverId: row.serverId,
  name: row.name,
  adapter: row.adapter,
  baseUrl: row.baseUrl,
  sectionUrl: row.sectionUrl,
  intervalSeconds: row.intervalSeconds,
  isEnabled: row.isEnabled,
  selectors: (row.selectors ?? {}) as Record<string, string>,
  maxPages: row.maxPages,
  threadMaxPages: row.threadMaxPages,
  includeSticky: row.includeSticky,
  addToCases: row.addToCases,
  requestTimeoutMs: row.requestTimeoutMs,
  userAgent: row.userAgent,
  consecutiveFailures: row.consecutiveFailures,
  defaultStatusId: row.server.caseStatuses[0]?.id ?? null,
  deadlineHours: row.server.defaultDeadlineHours,
  displayName: row.displayName ?? row.name,
  notifyEnabled: row.notifyEnabled,
  notifyChannelId: row.notifyChannelId,
  notifyWebhookUrl: row.notifyWebhookUrl,
  notifyText: row.notifyText,
  forumChannelId: row.forumChannelId,
  forumWebhookUrl: row.forumWebhookUrl,
  forumText: row.forumText,
  forumMentions: Array.isArray(row.forumMentions) ? (row.forumMentions as string[]) : [],
  notifyMentions: Array.isArray(row.notifyMentions) ? (row.notifyMentions as string[]) : [],
});

export class PrismaRoleBindingRepository implements RoleBindingRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async get(serverId: string, key: string): Promise<string[]> {
    const row = await this.prisma.roleBinding.findUnique({
      where: { serverId_key: { serverId, key } },
      select: { roleIds: true },
    });
    return row?.roleIds ?? [];
  }

  async set(serverId: string, key: string, roleIds: string[]): Promise<void> {
    if (roleIds.length === 0) {
      await this.prisma.roleBinding.deleteMany({ where: { serverId, key } });
      return;
    }

    await this.prisma.roleBinding.upsert({
      where: { serverId_key: { serverId, key } },
      update: { roleIds },
      create: { serverId, key, roleIds },
    });
  }
}

export class PrismaStaleRepository implements StaleRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listStale(serverId: string, olderThan: Date, limit: number): Promise<StaleCase[]> {
    const rows = await this.prisma.case.findMany({
      where: {
        serverId,
        archivedAt: null,
        AND: [
          {
            OR: [
              { statusChangedAt: { lt: olderThan } },
              { statusChangedAt: null, discoveredAt: { lt: olderThan } },
            ],
          },
          { OR: [{ lastJudgeReplyAt: null }, { lastJudgeReplyAt: { lt: olderThan } }] },
          { OR: [{ statusId: null }, { status: { is: { isTerminal: false } } }] },
        ],
      },
      orderBy: [{ statusChangedAt: { sort: "asc", nulls: "first" } }, { discoveredAt: "asc" }],
      take: limit,
      select: {
        id: true,
        serverId: true,
        title: true,
        url: true,
        statusChangedAt: true,
        discoveredAt: true,
        lastJudgeReplyAt: true,
        staleRemindedAt: true,
        remindersMutedUntil: true,
      },
    });

    return rows.map((row) => {
      const statusSince = row.statusChangedAt ?? row.discoveredAt;
      return {
        id: row.id,
        serverId: row.serverId,
        title: row.title,
        url: row.url,
        since: row.lastJudgeReplyAt && row.lastJudgeReplyAt > statusSince ? row.lastJudgeReplyAt : statusSince,
        remindedAt: row.staleRemindedAt,
        mutedUntil: row.remindersMutedUntil,
      };
    });
  }

  async markReminded(caseId: string, at: Date): Promise<void> {
    await this.prisma.case.update({ where: { id: caseId }, data: { staleRemindedAt: at } });
  }
}

function firstPostAuthor(name: string | null | undefined): string | null {
  const value = name?.trim();
  return value && value !== "unknown" ? value : null;
}
