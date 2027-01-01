import { randomUUID } from "node:crypto";
import {
  CHANNEL_BINDING,
  isFinalDecision,
  type DiscordArtifactKind,
  type PendingNotificationRecord,
} from "@court/core";
import { AppError, NotFoundError, type Logger } from "@court/shared";
import {
  BOT_COMMANDS_CHANNEL,
  formatMention,
  prismaExecutor,
  signalChannel,
  toCents,
  toJson,
  type DiscordArtifactRow,
  type PrismaClient,
} from "@court/db";
import {
  buildParolePostEmbed,
  buildRehabilitationPostEmbed,
  type ProbeState,
} from "@court/notifications";
import type { DiscordComposition } from "@court/notifications/discord-sync";

export type RecoveryState =
  | "ACTIVE"
  | "MISSING"
  | "CHANNEL_MISSING"
  | "NO_ACCESS"
  | "UNKNOWN"
  | "NOT_PUBLISHED";

export interface RecoveryItem {
  target: string;
  kind: DiscordArtifactKind;
  label: string;
  caseId: string | null;
  channelId: string | null;
  messageId: string | null;
  createdAt: Date | null;
  state: RecoveryState;
  note: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOARD_KEYS: string[] = [CHANNEL_BINDING.staffBoard, CHANNEL_BINDING.workloadBoard];

const STATE_OF: Record<ProbeState, RecoveryState> = {
  ok: "ACTIVE",
  missing_message: "MISSING",
  missing_channel: "CHANNEL_MISSING",
  no_access: "NO_ACCESS",
  unknown: "UNKNOWN",
};

const fail = (message: string, status = 409): AppError =>
  new AppError(message, "RECOVERY_FAILED", status);

function describe(error: string | null): string {
  switch (error) {
    case "discord:10003":
      return "канал или ветка удалены";
    case "discord:10008":
      return "сообщение не найдено";
    case "discord:50001":
    case "discord:50013":
      return "у бота нет доступа к каналу";
    default:
      return error ?? "Discord не принял сообщение";
  }
}

type SubmissionTable = "legal_rehabilitations" | "paroles";

export class RecoveryService {
  constructor(
    private readonly deps: DiscordComposition & { prisma: PrismaClient; logger: Logger },
  ) {}

  async overview(serverId: string): Promise<{
    boards: RecoveryItem[];
    approvals: RecoveryItem[];
    submissions: RecoveryItem[];
  }> {
    const { prisma } = this.deps;

    const [bindings, approvals] = await Promise.all([
      prisma.channelBinding.findMany({ where: { serverId, key: { in: BOARD_KEYS } } }),
      prisma.statusApproval.findMany({
        where: { serverId },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { status: { select: { name: true } }, case: { select: { title: true } } },
      }),
    ]);

    const boards = BOARD_KEYS.map((key): RecoveryItem => {
      const binding = bindings.find((b) => b.key === key);
      return {
        target: `board:${key}`,
        kind: key === CHANNEL_BINDING.staffBoard ? "STAFF_BOARD" : "WORKLOAD_BOARD",
        label: key === CHANNEL_BINDING.staffBoard ? "Доска состава" : "Доска занятости",
        caseId: null,
        channelId: binding?.channelId ?? null,
        messageId: binding?.messageId ?? null,
        createdAt: binding?.updatedAt ?? null,
        state: binding?.messageId ? "ACTIVE" : "NOT_PUBLISHED",
        note: binding ? null : "канал не задан в настройках",
      };
    });

    const sql = prismaExecutor(prisma);
    const submissions: RecoveryItem[] = [];

    for (const table of ["legal_rehabilitations", "paroles"] as const) {
      const rows = await sql.query<{
        id: string;
        subject: string;
        channelId: string | null;
        messageId: string | null;
        createdAt: Date;
      }>(
        `SELECT id, subject_nickname AS subject, discord_channel_id AS "channelId",
                discord_message_id AS "messageId", created_at AS "createdAt"
           FROM ${table}
          WHERE server_id = $1 AND deleted_at IS NULL
          ORDER BY created_at DESC LIMIT 50`,
        [serverId],
      );

      for (const row of rows) {
        const rehab = table === "legal_rehabilitations";
        submissions.push({
          target: `${rehab ? "rehabilitation" : "parole"}:${row.id}`,
          kind: rehab ? "REHABILITATION_POST" : "PAROLE_POST",
          label: `${rehab ? "Юридическая реабилитация" : "УДО"}: ${row.subject}`,
          caseId: null,
          channelId: row.channelId,
          messageId: row.messageId,
          createdAt: row.createdAt,
          state: row.messageId ? "ACTIVE" : "NOT_PUBLISHED",
          note: null,
        });
      }
    }

    submissions.sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));

    return {
      boards,
      approvals: approvals.map((row) => ({
        target: `approval:${row.id}`,
        kind: "APPROVAL_REQUEST",
        label: `«${row.status.name}»: ${row.case.title}`,
        caseId: row.caseId,
        channelId: row.channelId,
        messageId: row.messageId,
        createdAt: row.createdAt,
        state: row.messageId ? "ACTIVE" : "NOT_PUBLISHED",
        note: APPROVAL_STATE_RU[row.state] ?? null,
      })),
      submissions,
    };
  }

  async caseObjects(serverId: string, caseId: string): Promise<RecoveryItem[]> {
    const row = await this.deps.prisma.case.findFirst({
      where: { id: caseId, serverId },
      select: {
        id: true,
        title: true,
        embedChannelId: true,
        embedMessageId: true,
        cardSuppressed: true,
        assignmentChannelId: true,
        assignmentMessageId: true,
        hearingAt: true,
        hearingCardChannelId: true,
        hearingCardMessageId: true,
        hearingNoticeChannelId: true,
        hearingNoticeMessageId: true,
        status: { select: { name: true, isTerminal: true, requiresApproval: true, pingRoleIds: true } },
        approvals: {
          orderBy: { createdAt: "desc" },
          take: 10,
          include: { status: { select: { name: true } } },
        },
      },
    });
    if (!row) throw new NotFoundError("Обращение", caseId);

    const item = (
      target: string,
      kind: DiscordArtifactKind,
      label: string,
      channelId: string | null,
      messageId: string | null,
      note: string | null = null,
    ): RecoveryItem => ({
      target,
      kind,
      label,
      caseId,
      channelId,
      messageId,
      createdAt: null,
      state: messageId ? "ACTIVE" : "NOT_PUBLISHED",
      note,
    });

    const items: RecoveryItem[] = [
      item(
        `case-thread:${caseId}`,
        "CASE_THREAD",
        "Ветка обращения и сообщение о назначении",
        row.assignmentChannelId,
        row.assignmentMessageId,
      ),
    ];

    if (row.hearingAt || row.hearingCardMessageId) {
      items.push(
        item(`hearing-card:${caseId}`, "HEARING_CARD", "Карточка заседания в ветке", row.hearingCardChannelId, row.hearingCardMessageId),
        item(`hearing-notice:${caseId}`, "HEARING_NOTICE", "Оповещение в канале заседаний", row.hearingNoticeChannelId, row.hearingNoticeMessageId),
      );
    }

    for (const approval of row.approvals) {
      items.push({
        ...item(
          `approval:${approval.id}`,
          "APPROVAL_REQUEST",
          `Подтверждение решения «${approval.status.name}»`,
          approval.channelId,
          approval.messageId,
          APPROVAL_STATE_RU[approval.state] ?? null,
        ),
        createdAt: approval.createdAt,
      });
    }

    if (row.status && isFinalDecision(row.status)) {
      items.push({
        ...item(`decision:${caseId}`, "DECISION_ANNOUNCEMENT", `Отпись в канал решений «${row.status.name}»`, null, null, "отправить ещё раз"),
        state: "UNKNOWN",
      });
    }
    if (row.status && pingRoles(row.status.pingRoleIds).length > 0) {
      items.push({
        ...item(`status-ping:${caseId}`, "STATUS_PING", `Пинг ролей статуса «${row.status.name}»`, null, null, "отправить ещё раз"),
        state: "UNKNOWN",
      });
    }

    return items;
  }

  async artifacts(
    serverId: string,
    filter: {
      kind?: string;
      state?: "ACTIVE" | "MISSING" | "CHANNEL_MISSING";
      caseId?: string;
      includeSuperseded?: boolean;
      page: number;
      perPage: number;
    },
  ): Promise<{ total: number; items: (RecoveryItem & { superseded: boolean; restored: boolean })[] }> {
    const { total, items } = await this.deps.artifacts.list(serverId, {
      kind: filter.kind ?? null,
      state: filter.state ?? null,
      caseId: filter.caseId ?? null,
      includeSuperseded: filter.includeSuperseded ?? false,
      limit: filter.perPage,
      offset: (filter.page - 1) * filter.perPage,
    });

    return {
      total,
      items: items.map((row) => ({
        target: `artifact:${row.id}`,
        kind: row.kind,
        label: row.label,
        caseId: row.caseId,
        channelId: row.channelId,
        messageId: row.messageId,
        createdAt: row.createdAt,
        state: row.state,
        note: row.supersededAt ? "заменено более новой публикацией" : null,
        superseded: row.supersededAt !== null,
        restored: row.restoredFromId !== null,
      })),
    };
  }

  async artifactsForMessages(
    serverId: string,
    messageIds: string[],
  ): Promise<Map<string, { id: string; label: string; kind: string; restored: boolean; superseded: boolean }>> {
    const result = new Map<string, { id: string; label: string; kind: string; restored: boolean; superseded: boolean }>();
    if (!messageIds.length) return result;
    const rows = await prismaExecutor(this.deps.prisma).query<{
      id: string;
      message_id: string;
      label: string;
      kind: string;
      superseded: boolean;
      restored: boolean;
    }>(
      `SELECT DISTINCT ON (a.message_id) a.id, a.message_id, a.label, a.kind,
              (a.superseded_at IS NOT NULL) AS superseded,
              EXISTS (SELECT 1 FROM discord_artifacts r WHERE r.restored_from_id = a.id) AS restored
         FROM discord_artifacts a
        WHERE a.server_id = $1 AND a.message_id = ANY($2::text[])
        ORDER BY a.message_id, a.created_at DESC`,
      [serverId, messageIds],
    );
    for (const row of rows) {
      result.set(row.message_id, { id: row.id, label: row.label, kind: row.kind, restored: row.restored, superseded: row.superseded });
    }
    return result;
  }

  async artifactMessage(serverId: string, target: string): Promise<string | null> {
    if (!target.startsWith("artifact:")) return null;
    const row = await this.deps.artifacts.get(serverId, target.slice("artifact:".length));
    return row?.messageId ?? null;
  }

  async probe(
    serverId: string,
    entries: { channelId: string; messageId: string | null; artifactId?: string | null }[],
  ): Promise<RecoveryState[]> {
    const results: RecoveryState[] = new Array(entries.length);
    let cursor = 0;

    const worker = async (): Promise<void> => {
      for (let index = cursor++; index < entries.length; index = cursor++) {
        const entry = entries[index]!;
        const { state } = await this.deps.discord.probe(entry.channelId, entry.messageId);
        results[index] = STATE_OF[state];

        if (entry.artifactId && (state === "ok" || state === "missing_message" || state === "missing_channel")) {
          const artifact = await this.deps.artifacts.get(serverId, entry.artifactId);
          if (artifact) {
            await this.deps.artifacts.markState(
              artifact.id,
              state === "ok" ? "ACTIVE" : state === "missing_message" ? "MISSING" : "CHANNEL_MISSING",
            );
          }
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(3, entries.length) }, worker));
    return results;
  }

  // Перерегистрация slash-команд.
  async resyncCommands(): Promise<boolean> {
    return signalChannel(this.deps.prisma, BOT_COMMANDS_CHANNEL, this.deps.logger);
  }

  async restore(serverId: string, target: string): Promise<string> {
    const separator = target.indexOf(":");
    const type = separator > 0 ? target.slice(0, separator) : target;
    const ref = separator > 0 ? target.slice(separator + 1) : "";

    if (type === "board") return this.restoreBoard(serverId, ref);
    if (!UUID.test(ref)) throw fail("Некорректный адрес объекта", 400);

    switch (type) {
      case "case-card":
        return this.restoreCaseCard(serverId, ref);
      case "case-thread":
        return this.restoreCaseThread(serverId, ref);
      case "hearing-card":
        return this.restoreHearingCard(serverId, ref);
      case "hearing-notice":
        return this.restoreHearingNotice(serverId, ref);
      case "approval":
        return this.restoreApproval(serverId, ref);
      case "rehabilitation":
        return this.restoreSubmission(serverId, "legal_rehabilitations", ref);
      case "parole":
        return this.restoreSubmission(serverId, "paroles", ref);
      case "decision":
        return this.repeatDecision(serverId, ref);
      case "status-ping":
        return this.repeatStatusPing(serverId, ref);
      case "artifact":
        return this.restoreArtifact(serverId, ref);
      default:
        throw fail("Неизвестный вид объекта", 400);
    }
  }

  private async state(channelId: string | null, messageId: string | null): Promise<ProbeState | null> {
    if (!channelId) return null;
    const { state } = await this.deps.discord.probe(channelId, messageId);
    if (state === "no_access") throw fail("У бота нет доступа к каналу — проверьте его права в Discord");
    if (state === "unknown") throw fail("Discord не ответил — повторите позже", 502);
    return state;
  }

  private async restoreBoard(serverId: string, key: string): Promise<string> {
    if (!BOARD_KEYS.includes(key)) throw fail("Неизвестная доска", 400);

    const binding = await this.deps.prisma.channelBinding.findUnique({
      where: { serverId_key: { serverId, key } },
    });
    if (!binding) throw fail("Канал доски не задан — выберите его в «Настройках»");

    const channel = await this.state(binding.channelId, null);
    if (channel === "missing_channel") {
      throw fail("Канал доски удалён — выберите новый в «Настройках»");
    }

    const message = binding.messageId ? await this.state(binding.channelId, binding.messageId) : null;
    if (message === "ok") {
      if (key === CHANNEL_BINDING.staffBoard) await this.deps.sync.refreshStaffBoard(serverId);
      else await this.deps.sync.refreshWorkloadBoard(serverId);
      return "Доска на месте — содержимое обновлено";
    }

    const messageId = await this.deps.sync.restoreBoard(serverId, key);
    if (!messageId) throw fail("Discord не принял сообщение доски", 502);
    return "Доска опубликована заново";
  }

  private async requireCase(serverId: string, caseId: string) {
    const info = await this.deps.cases.getCaseInfo(caseId);
    if (!info || info.serverId !== serverId) throw new NotFoundError("Обращение", caseId);
    return info;
  }

  private async restoreCaseCard(serverId: string, caseId: string): Promise<string> {
    await this.requireCase(serverId, caseId);
    throw fail("Карточки обращений больше не публикуются: сведения по делу — в сообщении о назначении в ветке", 410);
  }

  private async restoreCaseThread(serverId: string, caseId: string): Promise<string> {
    const info = await this.requireCase(serverId, caseId);
    const oldThread = info.assignmentChannelId;

    const state = oldThread ? await this.state(oldThread, info.assignmentMessageId) : null;
    if (state === "ok") {
      await this.deps.sync.refreshCaseInfo(caseId);
      return "Ветка и сообщение о назначении на месте — карточка дела обновлена";
    }

    if (state === "missing_channel") await this.deps.cases.forgetAssignmentMessage(caseId);

    const record = await this.assignmentNotification(serverId, caseId, info);
    if (!record) {
      throw fail("По обращению нет председательствующего судьи — сообщение о назначении не из чего собрать");
    }

    const outcome = await this.deps.dispatcher.dispatchSingle(record);
    if (outcome !== "sent") {
      const row = await this.deps.prisma.notification.findUnique({
        where: { id: record.id },
        select: { lastError: true },
      });
      throw fail(`Сообщение о назначении не отправлено: ${describe(row?.lastError ?? null)}`, 502);
    }

    const done = ["сообщение о назначении отправлено"];
    const threadRecreated = !oldThread || state === "missing_channel";

    if (threadRecreated) {
      if (info.hearingAt && (!info.hearingCard || info.hearingCard.channelId === oldThread)) {
        const card = await this.deps.dispatcher.restoreHearingCard(caseId);
        done.push(card.ok ? "карточка заседания возвращена" : `карточка заседания: ${describe(card.error)}`);
      }

      const approvals = await this.deps.prisma.statusApproval.findMany({
        where: { caseId, serverId, ...(oldThread ? { channelId: oldThread } : { messageId: null }) },
        select: { id: true },
      });
      for (const approval of approvals) {
        await this.restoreApproval(serverId, approval.id, true).catch(() => undefined);
      }
      if (approvals.length > 0) done.push(`запросов на подтверждение возвращено: ${approvals.length}`);
    }

    return `Готово: ${done.join(", ")}`;
  }

  private async assignmentNotification(
    serverId: string,
    caseId: string,
    info: Awaited<ReturnType<RecoveryService["requireCase"]>>,
  ): Promise<PendingNotificationRecord | null> {
    const { prisma } = this.deps;

    const previous = await prisma.notification.findFirst({
      where: { serverId, eventType: "JUDGE_ASSIGNED", payload: { path: ["caseId"], equals: caseId } },
      orderBy: { createdAt: "desc" },
      select: { payload: true },
    });

    const caseRow = await prisma.case.findUnique({
      where: { id: caseId },
      select: { parserConfig: { select: { name: true, displayName: true } } },
    });

    const base = (previous?.payload ?? {}) as Record<string, unknown>;
    const assignee =
      info.presidingJudgeDiscordId ??
      (typeof base.assigneeDiscordId === "string" ? base.assigneeDiscordId : null);
    if (!assignee) return null;

    const payload: Record<string, unknown> = {
      ...base,
      caseId,
      caseTitle: info.caseTitle,
      caseUrl: info.caseUrl,
      sectionName: caseRow?.parserConfig
        ? (caseRow.parserConfig.displayName ?? caseRow.parserConfig.name)
        : (base.sectionName ?? null),
      assigneeDiscordId: assignee,
      actorDiscordId: base.actorDiscordId ?? null,
    };

    const now = new Date();
    const row = await prisma.notification.create({
      data: {
        serverId,
        eventType: "JUDGE_ASSIGNED",
        dedupeKey: `JUDGE_ASSIGNED:restore:${caseId}:${randomUUID()}`,
        payload: toJson(payload),
        status: "PROCESSING",
        attempts: 1,
        processingAt: now,
        scheduledFor: new Date(now.getTime() + 60_000),
      },
      select: { id: true, dedupeKey: true },
    });

    const setting = await prisma.notificationSetting.findUnique({
      where: { serverId_eventType: { serverId, eventType: "JUDGE_ASSIGNED" } },
    });
    const mentions = Array.isArray(setting?.mentions) ? setting.mentions : [];

    return {
      id: row.id,
      serverId,
      eventType: "JUDGE_ASSIGNED",
      dedupeKey: row.dedupeKey,
      payload,
      attempts: 1,
      channelId: setting?.channelId ?? null,
      channelKind: setting?.channelKind ?? "TEXT",
      mentions: mentions.map(formatMention).filter((m): m is string => m !== null),
      isEnabled: true,
    };
  }

  private async restoreHearingCard(serverId: string, caseId: string): Promise<string> {
    const info = await this.requireCase(serverId, caseId);
    const state = info.hearingCard ? await this.state(info.hearingCard.channelId, info.hearingCard.messageId) : null;
    if (state === "ok") throw fail("Карточка заседания на месте — восстанавливать нечего");

    const result = await this.deps.dispatcher.restoreHearingCard(caseId);
    if (!result.ok) throw fail(`Карточка заседания не восстановлена: ${describe(result.error)}`);
    return "Карточка заседания опубликована заново";
  }

  private async restoreHearingNotice(serverId: string, caseId: string): Promise<string> {
    const info = await this.requireCase(serverId, caseId);

    const setting = await this.deps.prisma.notificationSetting.findUnique({
      where: { serverId_eventType: { serverId, eventType: "HEARING_SCHEDULED" } },
      select: { channelId: true },
    });
    if (!setting?.channelId) throw fail("Канал заседаний не настроен — задайте его в «Уведомлениях»");

    const notice = info.hearingNotice;
    if (notice && notice.channelId === setting.channelId) {
      const state = await this.state(notice.channelId, notice.messageId);
      if (state === "ok") throw fail("Оповещение на месте — восстанавливать нечего");
    }

    const result = await this.deps.dispatcher.restoreHearingNotice(caseId, setting.channelId);
    if (!result.ok) throw fail(`Оповещение не отправлено: ${describe(result.error)}`);
    return "Оповещение о заседании отправлено заново";
  }

  private async restoreApproval(serverId: string, approvalId: string, skipProbe = false): Promise<string> {
    const approval = await this.deps.prisma.statusApproval.findFirst({
      where: { id: approvalId, serverId },
      include: {
        status: { select: { name: true } },
        case: { select: { title: true, url: true } },
        requestedBy: { select: { discordUserId: true } },
        decidedBy: { select: { discordUserId: true } },
      },
    });
    if (!approval) throw new NotFoundError("Заявка на подтверждение", approvalId);

    if (!skipProbe && approval.channelId && approval.messageId) {
      const state = await this.state(approval.channelId, approval.messageId);
      if (state === "ok") throw fail("Сообщение с заявкой на месте — восстанавливать нечего");
    }

    const settled = approval.state === "APPROVED" || approval.state === "REJECTED";
    const location = await this.deps.messenger.requestDecision(serverId, {
      approvalId: approval.id,
      caseId: approval.caseId,
      caseTitle: approval.case.title,
      caseUrl: approval.case.url,
      statusName: approval.status.name,
      requestedByDiscordId: approval.requestedBy.discordUserId,
      decision:
        settled && approval.decidedBy
          ? {
              approved: approval.state === "APPROVED",
              deciderDiscordId: approval.decidedBy.discordUserId,
              decidedAt: approval.decidedAt ?? approval.createdAt,
            }
          : null,
      cancelled: approval.state === "CANCELLED",
    });

    if (!location) throw fail("Канал подтверждений не настроен или недоступен боту");

    await this.deps.prisma.statusApproval.update({ where: { id: approval.id }, data: location });
    return "Сообщение с заявкой опубликовано заново";
  }

  private async restoreSubmission(serverId: string, table: SubmissionTable, id: string): Promise<string> {
    const sql = prismaExecutor(this.deps.prisma);
    const rehab = table === "legal_rehabilitations";

    const [row] = await sql.query<{
      subjectNickname: string;
      subjectPassport: string | null;
      articles: string | null;
      amount: unknown;
      documentUrl: string | null;
      submittedBy: string | null;
      employeeNickname: string | null;
      memberDiscordId: string;
      channelId: string | null;
      threadId: string | null;
      messageId: string | null;
      createdAt: Date;
    }>(
      `SELECT s.subject_nickname AS "subjectNickname",
              s.subject_passport AS "subjectPassport",
              ${rehab ? "NULL" : "s.articles"} AS "articles",
              s.amount, s.document_url AS "documentUrl",
              s.submitted_by_discord_id AS "submittedBy",
              s.employee_nickname AS "employeeNickname",
              u.discord_user_id AS "memberDiscordId",
              s.discord_channel_id AS "channelId", s.discord_thread_id AS "threadId",
              s.discord_message_id AS "messageId", s.created_at AS "createdAt"
         FROM ${table} s
         JOIN server_members m ON m.id = s.member_id
         JOIN users u ON u.id = m.user_id
        WHERE s.server_id = $1 AND s.id = $2 AND s.deleted_at IS NULL`,
      [serverId, id],
    );
    if (!row) throw new NotFoundError(rehab ? "Заявка на реабилитацию" : "Заявка на УДО", id);

    if (row.channelId && row.messageId) {
      const state = await this.state(row.channelId, row.messageId);
      if (state === "ok") throw fail("Карточка заявки на месте — восстанавливать нечего");
    }

    const [settings] = await sql.query<{ rehab: string | null; parole: string | null }>(
      `SELECT rehabilitation_thread_id AS rehab, parole_thread_id AS parole
         FROM economy_settings WHERE server_id = $1`,
      [serverId],
    );
    const channelId = (rehab ? settings?.rehab : settings?.parole) ?? row.threadId ?? row.channelId;
    if (!channelId) throw fail("Ветка для заявок не настроена — задайте её в разделе «Экономика»");

    const submittedBy = row.submittedBy ?? row.memberDiscordId;
    const embed = rehab
      ? buildRehabilitationPostEmbed({
          submittedByDiscordId: submittedBy,
          submittedByName: row.employeeNickname,
          subjectNickname: row.subjectNickname,
          subjectPassport: row.subjectPassport,
          amountCents: toCents(row.amount),
          documentUrl: row.documentUrl ?? "—",
          createdAt: new Date(row.createdAt),
        })
      : buildParolePostEmbed({
          submittedByDiscordId: submittedBy,
          submittedByName: row.employeeNickname,
          subjectNickname: row.subjectNickname,
          subjectPassport: row.subjectPassport,
          articles: row.articles ?? "—",
          amountCents: toCents(row.amount),
          documentUrl: row.documentUrl ?? "—",
          createdAt: new Date(row.createdAt),
        });

    const sent = await this.deps.delivery.send(channelId, embed, undefined, undefined, {
      track: {
        serverId,
        kind: rehab ? "REHABILITATION_POST" : "PAROLE_POST",
        slot: `${table}:${id}`,
        label: `${rehab ? "Юридическая реабилитация" : "УДО"}: ${row.subjectNickname}`,
        entityId: id,
      },
    });
    if (!sent.ok || !sent.messageId) throw fail(`Карточка заявки не отправлена: ${describe(sent.error)}`);

    await sql.query(
      `UPDATE ${table}
          SET discord_channel_id = $2, discord_thread_id = $2, discord_message_id = $3, updated_at = NOW()
        WHERE id = $1`,
      [id, channelId, sent.messageId],
    );

    return "Карточка заявки опубликована заново";
  }

  private async repeatDecision(serverId: string, caseId: string): Promise<string> {
    const row = await this.deps.prisma.case.findFirst({
      where: { id: caseId, serverId },
      select: { status: { select: { name: true, isTerminal: true, requiresApproval: true } } },
    });
    if (!row) throw new NotFoundError("Обращение", caseId);
    if (!row.status || !isFinalDecision(row.status)) {
      throw fail("У обращения нет окончательного решения — отписываться не о чем");
    }

    const binding = await this.deps.prisma.channelBinding.findUnique({
      where: { serverId_key: { serverId, key: CHANNEL_BINDING.decisions } },
    });
    if (!binding) throw fail("Канал решений не задан в «Настройках»");
    if ((await this.state(binding.channelId, null)) === "missing_channel") {
      throw fail("Канал решений удалён — выберите новый в «Настройках»");
    }

    await this.deps.messenger.announce(serverId, caseId, row.status.name);
    return "Отпись в канал решений отправлена";
  }

  private async repeatStatusPing(serverId: string, caseId: string): Promise<string> {
    const row = await this.deps.prisma.case.findFirst({
      where: { id: caseId, serverId },
      select: { status: { select: { name: true, pingRoleIds: true } } },
    });
    if (!row) throw new NotFoundError("Обращение", caseId);

    const roles = pingRoles(row.status?.pingRoleIds);
    if (!row.status || roles.length === 0) throw fail("У текущего статуса нет ролей для пинга");

    await this.deps.messenger.pingStatusRoles(caseId, roles, row.status.name);
    return "Пинг ролей отправлен";
  }

  private async restoreArtifact(serverId: string, id: string): Promise<string> {
    const row = await this.deps.artifacts.get(serverId, id);
    if (!row) throw new NotFoundError("Опубликованное сообщение", id);

    const byCase = (restore: (serverId: string, caseId: string) => Promise<string>) => {
      if (!row.caseId) return this.restoreSnapshot(serverId, row);
      return restore.call(this, serverId, row.caseId);
    };

    switch (row.kind) {
      case "STAFF_BOARD":
      case "WORKLOAD_BOARD":
        return this.restoreBoard(serverId, row.slot.replace(/^binding:/, ""));
      case "CASE_CARD":
        return byCase(this.restoreCaseCard);
      case "CASE_THREAD":
      case "ASSIGNMENT_MESSAGE":
        return byCase(this.restoreCaseThread);
      case "HEARING_CARD":
        return byCase(this.restoreHearingCard);
      case "HEARING_NOTICE":
        return row.slot.startsWith("case:") ? byCase(this.restoreHearingNotice) : this.restoreSnapshot(serverId, row);
      case "APPROVAL_REQUEST":
        return row.entityId && UUID.test(row.entityId)
          ? this.restoreApproval(serverId, row.entityId)
          : this.restoreSnapshot(serverId, row);
      case "REHABILITATION_POST":
      case "PAROLE_POST":
        return row.entityId && UUID.test(row.entityId)
          ? this.restoreSubmission(serverId, row.kind === "PAROLE_POST" ? "paroles" : "legal_rehabilitations", row.entityId)
          : this.restoreSnapshot(serverId, row);
      default:
        return this.restoreSnapshot(serverId, row);
    }
  }

  private async restoreSnapshot(serverId: string, row: DiscordArtifactRow): Promise<string> {
    const state = await this.state(row.channelId, row.messageId);
    if (state === "ok") throw fail("Сообщение на месте — восстанавливать нечего");

    const opensThread = Boolean(row.threadId && row.parentChannelId);
    const body = (row.body ?? {}) as Record<string, unknown>;

    let result;
    let channelId = row.channelId;

    if (opensThread && state === "missing_channel") {
      result = await this.deps.discord.startThread(row.parentChannelId!, body);
      channelId = result.threadId ?? row.channelId;
    } else if (state === "missing_channel") {
      throw fail("Канал, где лежало сообщение, удалён — вернуть его некуда");
    } else {
      result = await this.deps.discord.postMessage(row.channelId, opensThread ? body.message : body);
    }

    if (!result.ok || !result.messageId) throw fail(`Сообщение не отправлено: ${describe(result.error)}`, 502);

    await this.deps.artifacts.markState(row.id, state === "missing_channel" ? "CHANNEL_MISSING" : "MISSING");
    await this.deps.artifacts.record({
      serverId,
      kind: row.kind,
      slot: row.slot,
      label: row.label,
      caseId: row.caseId,
      entityId: row.entityId,
      channelId,
      parentChannelId: row.parentChannelId,
      messageId: result.messageId,
      threadId: opensThread && state === "missing_channel" ? channelId : row.threadId,
      body: row.body,
      restoredFromId: row.id,
    });

    if (row.kind === "NOTIFICATION" && row.entityId && UUID.test(row.entityId)) {
      await this.deps.prisma.notification.updateMany({
        where: { id: row.entityId, serverId },
        data: { discordMessageId: result.messageId, channelId },
      });
    }

    return "Сообщение отправлено заново";
  }
}

const APPROVAL_STATE_RU: Record<string, string> = {
  PENDING: "ожидает решения",
  APPROVED: "подтверждено",
  REJECTED: "отклонено",
  CANCELLED: "отозвано",
};

const pingRoles = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
