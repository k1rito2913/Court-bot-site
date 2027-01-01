import {
  ROLE_BINDING,
  WEBHOOK_EVENTS,
  type ArtifactTrack,
  type CaseInfoRepository,
  type NotificationRepository,
  type PendingNotificationRecord,
  type RoleBindingRepository,
} from "@court/core";
import type { Logger } from "@court/shared";
import { buildCaseInfoEmbed } from "./embeds/caseInfo.embed";
import {
  buildHearingAnnouncementEmbed,
  buildHearingCancelledEmbed,
  buildHearingCancelledText,
  buildHearingMessage,
} from "./embeds/hearing.embed";
import {
  buildNotificationEmbed,
  buildReassignmentEmbed,
  leadLineFor,
  mentionsFor,
  reassignmentLine,
} from "./embeds/notification.embed";
import { PERMANENT_DELIVERY_ERRORS, type DeliveryResult, type MessageDelivery } from "./delivery";
import type { DiscordSync } from "./sync";
import { isDiscordId } from "@court/shared";

// Уведомления в ветку обращения.
const THREAD_BOUND: ReadonlySet<string> = new Set([
  "CASE_MESSAGE",
  "SECRETARY_ASSIGNED",
  "CASE_STALE",
  "COLLEGIAL_JUDGE_ASSIGNED",
  "DEADLINE_SOON",
  "DEADLINE_OVERDUE",
]);

export interface DispatchStats {
  sent: number;
  skipped: number;
  retried: number;
  failed: number;
}

export interface DispatcherConfig {
  batchSize: number;
  concurrency: number;
  maxAttempts: number;
  retryBaseDelayMs: number;
  caseCommandId?: string | null;
}

// Диспетчер outbox.
export class NotificationDispatcher {
  constructor(
    private readonly deps: {
      notifications: NotificationRepository;
      sync: DiscordSync;
      delivery: MessageDelivery;
      cases: CaseInfoRepository;
      roles: RoleBindingRepository;
      logger: Logger;
    },
    private readonly config: DispatcherConfig,
  ) {}

  async dispatchPending(now: Date): Promise<DispatchStats> {
    const stats: DispatchStats = { sent: 0, skipped: 0, retried: 0, failed: 0 };
    const batch = await this.deps.notifications.claimPending(this.config.batchSize, now);
    const startedAt = Date.now();

    const lanes = new Map<string, PendingNotificationRecord[]>();

    for (const notification of batch) {
      const caseId = notification.payload.caseId;
      const key =
        (typeof caseId === "string" && caseId) || notification.channelId || notification.id;

      const lane = lanes.get(key);
      if (lane) lane.push(notification);
      else lanes.set(key, [notification]);
    }

    const refreshedCards = new Set<string>();
    const queue = [...lanes.values()];

    const worker = async (): Promise<void> => {
      for (let lane = queue.pop(); lane; lane = queue.pop()) {
        for (const notification of lane) {
          stats[await this.dispatchOne(notification, refreshedCards)]++;
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(this.config.concurrency, queue.length) }, worker),
    );

    if (batch.length > 0) {
      this.deps.logger.info(
        { ...stats, batch: batch.length, cases: lanes.size, ms: Date.now() - startedAt },
        "Уведомления обработаны",
      );
    }
    return stats;
  }

  private async caseInfoEmbed(notification: PendingNotificationRecord) {
    if (notification.eventType !== "JUDGE_ASSIGNED") return [];

    const caseId = notification.payload.caseId;
    if (typeof caseId !== "string") return [];

    try {
      const info = await this.deps.cases.getCaseInfo(caseId);
      return info ? [buildCaseInfoEmbed(info, this.config.caseCommandId)] : [];
    } catch (err) {
      this.deps.logger.warn(
        { caseId, err: String(err) },
        "Не удалось собрать карточку дела для уведомления",
      );
      return [];
    }
  }

  private async forumTopic(notification: PendingNotificationRecord) {
    if (notification.eventType !== "CASE_CREATED") return null;

    const caseId = notification.payload.caseId;
    if (typeof caseId !== "string") return null;

    try {
      const info = await this.deps.cases.getCaseInfo(caseId);
      return info ? { authorName: info.authorName ?? null, postedAt: info.postedAt ?? null } : null;
    } catch (err) {
      this.deps.logger.warn({ caseId, err: String(err) }, "Не удалось прочитать автора и дату обращения");
      return null;
    }
  }

  private async threadOf(caseId: string): Promise<string | null> {
    try {
      const info = await this.deps.cases.getCaseInfo(caseId);
      return info?.assignmentChannelId ?? null;
    } catch {
      return null;
    }
  }

  private async dispatchPlainText(
    notification: PendingNotificationRecord,
    channelId: string,
    content: string,
    fallback: { caseId: string; thread: string } | null = null,
  ): Promise<"sent" | "retried" | "failed"> {
    const options = {
      allowUserMentions: true,
      idempotencyKey: notification.dedupeKey,
      track: notificationTrack(notification),
    };

    let target = channelId;
    let result = await this.deps.delivery.sendText(target, content, options);

    if (!result.ok && fallback && target === fallback.thread && result.error === "discord:10003") {
      await this.forgetThread(fallback.caseId, fallback.thread);
      if (notification.channelId && notification.channelKind === "TEXT") {
        target = notification.channelId;
        result = await this.deps.delivery.sendText(target, content, options);
      }
    }

    if (result.ok) {
      await this.deps.notifications.markSent(notification.id, result.messageId, target);
      return "sent";
    }

    return this.recordFailure(notification, result);
  }

  private async forgetThread(caseId: string, thread: string): Promise<void> {
    this.deps.logger.warn({ caseId, thread }, "Ветка обращения удалена — указатель на неё забыт");
    try {
      await this.deps.cases.forgetAssignmentMessage(caseId);
    } catch (err) {
      this.deps.logger.warn({ caseId, err: String(err) }, "Не удалось забыть удалённую ветку");
    }
  }

  // Отправка одного уведомления.
  async dispatchSingle(
    notification: PendingNotificationRecord,
  ): Promise<"sent" | "skipped" | "retried" | "failed"> {
    return this.dispatchOne(notification, new Set());
  }

  private async dispatchOne(
    notification: PendingNotificationRecord,
    refreshedCards: Set<string> = new Set(),
  ): Promise<"sent" | "skipped" | "retried" | "failed"> {
    const outcome = await this.deliver(notification, refreshedCards);

    const caseId = notification.payload.caseId;
    if (notification.eventType === "JUDGE_ASSIGNED" && typeof caseId === "string" && outcome !== "retried") {
      await this.refreshCard(caseId);
    }

    return outcome;
  }

  private async refreshCard(caseId: string): Promise<void> {
    try {
      await this.deps.sync.refreshCaseInfo(caseId);
    } catch (err) {
      this.deps.logger.warn(
        { caseId, err: String(err) },
        "Не удалось обновить карточку дела после сообщения о назначении",
      );
    }
  }

  private announceReassignment(
    notification: PendingNotificationRecord,
    channelId: string,
    caseId: string,
  ): Promise<DeliveryResult> {
    const title = notification.payload.caseTitle;

    return this.deps.delivery.send(
      channelId,
      buildReassignmentEmbed(notification),
      reassignmentLine(notification) ?? undefined,
      undefined,
      {
        idempotencyKey: `${notification.dedupeKey}:reassign`,
        track: {
          serverId: notification.serverId,
          kind: "NOTIFICATION",
          slot: `notification:${notification.id}:reassign`,
          label: typeof title === "string" && title ? `Переназначение: ${title}` : "Переназначение",
          caseId,
          entityId: notification.id,
        },
      },
    );
  }

  private async deliver(
    notification: PendingNotificationRecord,
    refreshedCards: Set<string>,
  ): Promise<"sent" | "skipped" | "retried" | "failed"> {
    if (notification.skipReason || !notification.isEnabled) {
      await this.deps.notifications.markSkipped(notification.id, notification.skipReason || "тип события отключён");
      return "skipped";
    }

    if (notification.eventType === "DEADLINE_SOON") {
      const dueAt = notification.payload.dueAt;
      const dueTime = typeof dueAt === "string" ? Date.parse(dueAt) : Number.NaN;
      if (Number.isFinite(dueTime) && Date.now() >= dueTime) {
        await this.deps.notifications.markSkipped(notification.id, "срок ответа уже истёк");
        return "skipped";
      }
    }

    // Вебхук раздела форума, иначе — вебхук из настроек уведомления (если раздел не задал свой канал).
    const sectionHook = notification.payload.overrideWebhookUrl;
    const settingHook =
      WEBHOOK_EVENTS.has(notification.eventType) && !notification.payload.overrideChannelId ? notification.webhookUrl : null;
    const webhookUrl = typeof sectionHook === "string" && sectionHook ? sectionHook : settingHook;
    if (webhookUrl) {
      if (notification.eventType === "JUDGE_ASSIGNED") return this.deliverAssignmentViaWebhook(notification, webhookUrl);
      if (notification.eventType === "HEARING_SCHEDULED") return this.dispatchHearing(notification, null, caseIdOf(notification), webhookUrl);
      return this.deliverToWebhook(notification, webhookUrl);
    }

    const override = notification.payload.overrideChannelId;
    const channelId = typeof override === "string" && override ? override : notification.channelId;
    // Вид канала задаёт раздел форума, если он указал свой канал.
    const overrideKind = notification.payload.overrideChannelKind;
    const channelKind = overrideKind === "FORUM" || overrideKind === "TEXT" ? overrideKind : notification.channelKind;

    const caseId =
      typeof notification.payload.caseId === "string" ? notification.payload.caseId : null;

    void refreshedCards;

    const threadBound = THREAD_BOUND.has(notification.eventType);
    const thread = threadBound && caseId ? await this.threadOf(caseId) : null;
    const target = threadBound ? (thread ?? channelId) : channelId;

    if (!target) {
      await this.deps.notifications.markAwaitingChannel(
        notification.id,
        threadBound ? "нет ни ветки обращения, ни запасного канала" : "канал не настроен",
      );
      return "skipped";
    }

    const sectionRoles = notification.eventType === "CASE_CREATED" && Array.isArray(notification.payload.overrideMentions);
    const mentions = [...new Set([...mentionsFor(notification), ...(sectionRoles ? [] : notification.mentions)])];
    const content = [mentions.join(" "), customText(notification) ?? leadLineFor(notification)].filter(Boolean).join(" — ");

    if (notification.eventType === "HEARING_SCHEDULED") {
      return this.dispatchHearing(notification, target, caseId);
    }

    if (notification.eventType === "SECRETARY_ASSIGNED" || notification.eventType === "COLLEGIAL_JUDGE_ASSIGNED") {
      return this.dispatchPlainText(
        notification,
        target,
        involvedLine(notification),
        caseId && thread ? { caseId, thread } : null,
      );
    }

    const embeds = [
      buildNotificationEmbed(notification, await this.forumTopic(notification)),
      ...(await this.caseInfoEmbed(notification)),
    ];

    let existingThread = caseId ? await this.threadOf(caseId) : null;

    const previousCard =
      notification.eventType === "JUDGE_ASSIGNED" && caseId
        ? await this.deps.cases
            .getCaseInfo(caseId)
            .then((info) =>
              info?.assignmentChannelId && info.assignmentMessageId
                ? { channelId: info.assignmentChannelId, messageId: info.assignmentMessageId }
                : null,
            )
        : null;

    const send = async (address: string, thread: string | null): Promise<DeliveryResult> =>
      channelKind === "FORUM" && !thread
        ? this.deps.delivery.sendToForum(
            address,
            threadNameFor(notification),
            embeds,
            content || undefined,
            undefined,
            { track: notificationTrack(notification, true) },
          )
        : this.deps.delivery.send(
            thread ?? address,
            embeds,
            content || undefined,
            undefined,
            { idempotencyKey: notification.dedupeKey, track: notificationTrack(notification, false) },
          );

    if (notification.eventType === "JUDGE_ASSIGNED" && previousCard && caseId) {
      const rewritten = await this.deps.delivery.rewrite(previousCard.channelId, previousCard.messageId, embeds, content);
      if (rewritten.ok) {
        if (!notification.dedupeKey.startsWith("JUDGE_ASSIGNED:restore:")) {
          const announced = await this.announceReassignment(notification, previousCard.channelId, caseId);
          if (!announced.ok) return this.recordFailure(notification, announced);
        }

        await this.deps.notifications.markSent(notification.id, previousCard.messageId, previousCard.channelId);
        return "sent";
      }
      if (rewritten.error !== "discord:10008" && rewritten.error !== "discord:10003") {
        return this.recordFailure(notification, rewritten);
      }
    }

    let address: string | null = target;
    let result = await send(address, existingThread);

    if (!result.ok && existingThread && caseId && result.error === "discord:10003") {
      await this.forgetThread(caseId, existingThread);
      address = threadBound ? channelId : target;
      existingThread = null;

      if (!address) {
        await this.deps.notifications.markAwaitingChannel(
          notification.id,
          "ветка обращения удалена, запасной канал не настроен",
        );
        return "skipped";
      }

      result = await send(address, null);
    }

    if (result.ok) {
      await this.deps.notifications.markSent(
        notification.id,
        result.messageId,
        result.threadId ?? existingThread ?? address,
      );

      const caseId = notification.payload.caseId;
      if (
        notification.eventType === "JUDGE_ASSIGNED" &&
        typeof caseId === "string" &&
        result.messageId
      ) {
        await this.retireCaseCard(previousCard, result.messageId);

        await this.deps.cases.rememberAssignmentMessage(
          caseId,
          result.threadId ?? existingThread ?? address,
          result.messageId,
        );
      }

      return "sent";
    }

    return this.recordFailure(notification, result);
  }

  // Через вебхук: текст раздела или обычная строка, embed тот же.
  private async deliverToWebhook(
    notification: PendingNotificationRecord,
    webhookUrl: string,
  ): Promise<"sent" | "skipped" | "retried" | "failed"> {
    if (!this.deps.delivery.sendToWebhook) {
      await this.deps.notifications.markSkipped(notification.id, "отправка через вебхук недоступна");
      return "skipped";
    }

    const plain = notification.eventType === "SECRETARY_ASSIGNED" || notification.eventType === "COLLEGIAL_JUDGE_ASSIGNED";
    const embeds = plain ? [] : [buildNotificationEmbed(notification, await this.forumTopic(notification))];
    const content = plain
      ? involvedLine(notification)
      : [mentionsFor(notification).join(" "), customText(notification) ?? leadLineFor(notification)].filter(Boolean).join(" — ") ||
        undefined;
    const threadName = notification.payload.overrideWebhookForum === true ? threadNameFor(notification) : undefined;

    const result = await this.deps.delivery.sendToWebhook(webhookUrl, embeds, content, threadName, threadNameFor(notification));
    if (result.ok) {
      await this.deps.notifications.markSent(notification.id, result.messageId, result.threadId ?? null);
      return "sent";
    }
    return this.recordFailure(notification, result);
  }

  // Назначение судьи через вебхук: сообщение отправляет и правит вебхук,
  // в форум-канале вебхук сам открывает публикацию — она и есть ветка обращения.
  private async deliverAssignmentViaWebhook(
    notification: PendingNotificationRecord,
    webhookUrl: string,
  ): Promise<"sent" | "skipped" | "retried" | "failed"> {
    const { delivery } = this.deps;
    const caseId = caseIdOf(notification);
    if (!delivery.sendToWebhook || !delivery.editWebhookMessage || !caseId) {
      await this.deps.notifications.markSkipped(notification.id, "отправка через вебхук недоступна");
      return "skipped";
    }

    const embeds = [buildNotificationEmbed(notification, null), ...(await this.caseInfoEmbed(notification))];
    const content = [mentionsFor(notification).join(" "), customText(notification) ?? leadLineFor(notification)].filter(Boolean).join(" — ");

    const info = await this.deps.cases.getCaseInfo(caseId);
    const previous = info?.assignmentChannelId && info.assignmentMessageId
      ? { channelId: info.assignmentChannelId, messageId: info.assignmentMessageId }
      : null;

    // Переназначение: правим прежнее сообщение вебхуком, «Переназначение» пишет бот, если он есть.
    if (previous) {
      const edited = await delivery.editWebhookMessage(webhookUrl, previous.messageId, embeds, content);
      if (edited.ok) {
        if (!notification.dedupeKey.startsWith("JUDGE_ASSIGNED:restore:")) {
          const announced = await this.announceReassignment(notification, previous.channelId, caseId);
          if (!announced.ok) this.deps.logger.warn({ caseId, error: announced.error }, "«Переназначение» не отправлено: бота нет в ветке");
        }
        await this.deps.notifications.markSent(notification.id, previous.messageId, previous.channelId);
        return "sent";
      }
      if (edited.retryable) return this.recordFailure(notification, edited);
    }

    const result = await delivery.sendToWebhook(webhookUrl, embeds, content || undefined, undefined, threadNameFor(notification));
    if (!result.ok || !result.messageId) return this.recordFailure(notification, result);

    const where = result.threadId ?? null;
    await this.deps.notifications.markSent(notification.id, result.messageId, where);
    await this.retireCaseCard(previous, result.messageId);
    if (where) await this.deps.cases.rememberAssignmentMessage(caseId, where, result.messageId);
    return "sent";
  }

  // Объявление о заседании.
  private async dispatchHearing(
    notification: PendingNotificationRecord,
    channelId: string | null,
    caseId: string | null,
    webhookUrl: string | null = null,
  ): Promise<"sent" | "skipped" | "retried" | "failed"> {
    const info = caseId ? await this.deps.cases.getCaseInfo(caseId) : null;

    if (!caseId || !info) {
      await this.deps.notifications.markSkipped(notification.id, "обращение не найдено");
      return "skipped";
    }

    const cancelled = !info.hearingAt;
    const view = await this.hearingView(notification.serverId, info);

    const card = cancelled
      ? buildHearingCancelledEmbed(view)
      : buildHearingAnnouncementEmbed(view);

    const text = cancelled
      ? buildHearingCancelledText(view).slice(0, 1_900)
      : buildHearingMessage(view);

    const thread = await this.threadOf(caseId);
    const cardResult = await this.publishHearingCard(
      caseId,
      info,
      thread,
      card,
      notification.dedupeKey,
      notification.serverId,
    );

    if (!cardResult.ok) return this.recordFailure(notification, cardResult);

    if (webhookUrl) {
      const notice = await this.publishHearingNoticeViaWebhook(caseId, info.caseTitle, webhookUrl, text, cancelled);
      if (!notice.ok) return this.recordFailure(notification, notice);
      await this.deps.notifications.markSent(notification.id, notice.messageId, notice.threadId ?? null);
      return "sent";
    }

    if (!channelId) {
      await this.deps.notifications.markAwaitingChannel(notification.id, "канал не настроен");
      return "skipped";
    }

    const notice = await this.publishHearingNotice(
      caseId,
      info,
      channelId,
      text,
      notification.dedupeKey,
      notification.id,
      cancelled,
    );

    if (!notice.ok) return this.recordFailure(notification, notice);

    await this.deps.notifications.markSent(notification.id, notice.messageId, channelId);
    return "sent";
  }

  // Оповещение через вебхук; ветку обсуждения открывает бот, если он есть на сервере.
  private async publishHearingNoticeViaWebhook(
    caseId: string,
    caseTitle: string,
    webhookUrl: string,
    text: string,
    cancelled: boolean,
  ): Promise<DeliveryResult> {
    if (!this.deps.delivery.sendToWebhook) {
      return { ok: false, messageId: null, retryable: false, error: "отправка через вебхук недоступна" };
    }

    const sent = await this.deps.delivery.sendToWebhook(webhookUrl, [], text, undefined, `Заседание: ${caseTitle}`);
    if (!sent.ok || !sent.messageId) return sent;

    const channelId = sent.threadId ?? null;
    if (channelId && !cancelled) {
      const thread = await this.deps.delivery.createThread(channelId, sent.messageId, `Обсуждение: ${caseTitle}`);
      if (!thread.ok) this.deps.logger.info({ caseId, error: thread.error }, "Ветку обсуждения не открыть: бота нет в канале или это публикация форума");
    }
    if (channelId) await this.deps.cases.rememberHearingMessages(caseId, { notice: { channelId, messageId: sent.messageId } });
    return sent;
  }

  private async hearingView(
    serverId: string,
    info: NonNullable<Awaited<ReturnType<CaseInfoRepository["getCaseInfo"]>>>,
  ) {
    const presiding =
      info.presidingJudgeDiscordId || info.presidingJudgeName
        ? {
            displayName: info.presidingJudgeName ?? "",
            discordUserId: info.presidingJudgeDiscordId,
          }
        : null;

    return {
      caseTitle: info.caseTitle,
      caseUrl: info.caseUrl,
      presidingJudge: presiding,
      panelJudges: info.panelJudges,
      secretaries: info.secretaries,
      plaintiffs: info.parties.PLAINTIFF,
      prosecutor: info.parties.PROSECUTOR[0] ?? null,
      defendants: info.parties.DEFENDANT,
      hearingAt: info.hearingAt ?? new Date(),
      hearingPlace: info.hearingPlace,
      isOpen: info.hearingIsOpen,
      guardRoleIds: await this.guardRoles(serverId),
    };
  }

  // Восстановить карточку заседания.
  async restoreHearingCard(caseId: string): Promise<DeliveryResult> {
    const info = await this.deps.cases.getCaseInfo(caseId);
    if (!info) return { ok: false, messageId: null, retryable: false, error: "обращение не найдено" };
    if (!info.hearingAt) {
      return { ok: false, messageId: null, retryable: false, error: "заседание по делу не назначено" };
    }

    const thread = await this.threadOf(caseId);
    if (!thread) {
      return {
        ok: false,
        messageId: null,
        retryable: false,
        error: "у обращения нет ветки — сначала восстановите её",
      };
    }

    await this.deps.cases.rememberHearingMessages(caseId, { card: null });
    const view = await this.hearingView(info.serverId, info);

    return this.publishHearingCard(
      caseId,
      { hearingCard: null },
      thread,
      buildHearingAnnouncementEmbed(view),
      `restore:${caseId}:${Date.now()}`,
      info.serverId,
    );
  }

  // Восстановить оповещение.
  async restoreHearingNotice(caseId: string, channelId: string): Promise<DeliveryResult> {
    const info = await this.deps.cases.getCaseInfo(caseId);
    if (!info) return { ok: false, messageId: null, retryable: false, error: "обращение не найдено" };

    const view = await this.hearingView(info.serverId, info);
    const text = info.hearingAt
      ? buildHearingMessage(view)
      : buildHearingCancelledText(view).slice(0, 1_900);

    await this.deps.cases.rememberHearingMessages(caseId, { notice: null });
    return this.publishHearingNotice(
      caseId,
      { ...info, hearingNotice: null },
      channelId,
      text,
      `restore:${caseId}:${Date.now()}`,
      null,
      !info.hearingAt,
    );
  }

  private async retireCaseCard(
    previous: { channelId: string; messageId: string } | null,
    newMessageId: string,
  ): Promise<void> {
    if (!previous || previous.messageId === newMessageId) return;

    const result = await this.deps.delivery.remove(previous.channelId, previous.messageId);

    if (!result.ok && result.error !== "discord:10008" && result.error !== "discord:10003") {
      this.deps.logger.warn(
        { messageId: previous.messageId, error: result.error },
        "Не удалось удалить прежнюю карточку назначения",
      );
    }
  }

  private async guardRoles(serverId: string): Promise<string[]> {
    try {
      return await this.deps.roles.get(serverId, ROLE_BINDING.hearingGuards);
    } catch (err) {
      this.deps.logger.warn(
        { serverId, err: err instanceof Error ? err.message : String(err) },
        "Не удалось прочитать роли охраны зала",
      );
      return [];
    }
  }

  private async publishHearingCard(
    caseId: string,
    info: { hearingCard: { channelId: string; messageId: string } | null },
    thread: string | null,
    embed: ReturnType<typeof buildHearingAnnouncementEmbed>,
    idempotencyKey: string,
    serverId?: string,
  ): Promise<DeliveryResult> {
    const existing = info.hearingCard;

    if (existing) {
      const edited = await this.deps.delivery.replaceWithEmbed(
        existing.channelId,
        existing.messageId,
        embed,
      );

      if (edited.ok) return edited;

      if (edited.error !== "discord:10008" && edited.error !== "discord:10003") return edited;

      this.deps.logger.info(
        { caseId, error: edited.error },
        "Карточка заседания не найдена — будет отправлена заново",
      );
    }

    if (!thread) {
      return { ok: true, messageId: null, retryable: false, error: null };
    }

    const sent = await this.deps.delivery.send(thread, embed, undefined, undefined, {
      replyToMessageId: thread,
      idempotencyKey: `${idempotencyKey}:card`,
      track: serverId
        ? {
            serverId,
            kind: "HEARING_CARD",
            slot: `case:${caseId}:hearing_card`,
            label: "Карточка заседания",
            caseId,
          }
        : null,
    });

    if (sent.ok && sent.messageId) {
      await this.deps.cases.rememberHearingMessages(caseId, {
        card: { channelId: thread, messageId: sent.messageId },
      });
    }

    return sent;
  }

  private async publishHearingNotice(
    caseId: string,
    info: { serverId: string; caseTitle: string; hearingNotice: { channelId: string; messageId: string } | null },
    channelId: string,
    text: string,
    idempotencyKey: string,
    notificationId: string | null,
    cancelled: boolean,
  ): Promise<DeliveryResult> {
    const existing = info.hearingNotice?.channelId === channelId ? info.hearingNotice : null;

    const sent = await this.deps.delivery.sendText(channelId, text, {
      allowUserMentions: true,
      suppressEmbeds: true,
      replyToMessageId: existing?.messageId,
      idempotencyKey: `${idempotencyKey}:notice`,
      track: {
        serverId: info.serverId,
        kind: "HEARING_NOTICE",
        slot: existing ? `notification:${notificationId ?? idempotencyKey}:notice` : `case:${caseId}:hearing_notice`,
        label: `Оповещение о заседании: ${info.caseTitle}`,
        caseId,
        entityId: notificationId,
      },
    });
    if (sent.ok && sent.messageId && !cancelled) {
      await this.deps.delivery.createThread(
        channelId,
        sent.messageId,
        `Обсуждение: ${info.caseTitle}`,
      );
    }


    if (sent.ok && sent.messageId && !existing) {
      await this.deps.cases.rememberHearingMessages(caseId, {
        notice: { channelId, messageId: sent.messageId },
      });
    }

    return sent;
  }

  private async recordFailure(
    notification: PendingNotificationRecord,
    result: { retryable: boolean; error: string | null },
  ): Promise<"retried" | "failed"> {
    // attempts уже увеличен при захвате.
    const attempts = notification.attempts;
    const canRetry = result.retryable && attempts < this.config.maxAttempts;

    if (PERMANENT_DELIVERY_ERRORS.has(result.error ?? "")) {
      this.deps.logger.error(
        {
          notificationId: notification.id,
          serverId: notification.serverId,
          eventType: notification.eventType,
          channelId: notification.channelId,
          error: result.error,
        },
        "Канал недоступен боту — уведомление не доставлено, требуется настройка",
      );
    }
    const retryAt = canRetry
      ? new Date(Date.now() + this.config.retryBaseDelayMs * 2 ** (attempts - 1))
      : null;

    await this.deps.notifications.markFailed(notification.id, result.error ?? "unknown", retryAt);

    this.deps.logger[canRetry ? "warn" : "error"](
      { notificationId: notification.id, attempts, error: result.error },
      canRetry ? "Доставка не удалась, будет повтор" : "Доставка окончательно не удалась",
    );

    return canRetry ? "retried" : "failed";
  }
}

function involvedLine(notification: PendingNotificationRecord): string {
  const assignee = notification.payload.assigneeDiscordId;
  const who = typeof assignee === "string" && isDiscordId(assignee) ? `<@${assignee}>` : null;

  const title = notification.payload.caseTitle;
  const what = typeof title === "string" && title.trim() ? title.trim() : "обращения";

  const as =
    notification.eventType === "COLLEGIAL_JUDGE_ASSIGNED"
      ? "судьи коллегии"
      : "секретаря суда";

  const line = `Вы были привлечены к рассмотрению **${what}** в качестве ${as}.`;
  return who ? `${who} — ${line}` : line;
}

const caseIdOf = (notification: PendingNotificationRecord): string | null =>
  typeof notification.payload.caseId === "string" ? notification.payload.caseId : null;

// Свой текст: от раздела форума, иначе из настроек уведомления.
function customText(notification: PendingNotificationRecord): string | null {
  const text = notification.payload.contentText ?? notification.text;
  return typeof text === "string" && text.trim() ? text.trim() : null;
}

function threadNameFor(notification: PendingNotificationRecord): string {
  const title = notification.payload.caseTitle;
  return typeof title === "string" && title.trim() ? title.trim() : notification.eventType;
}

function notificationTrack(
  notification: PendingNotificationRecord,
  opensThread = false,
): ArtifactTrack {
  const caseId =
    typeof notification.payload.caseId === "string" ? notification.payload.caseId : null;
  const title =
    typeof notification.payload.caseTitle === "string" ? notification.payload.caseTitle : null;
  const lead = leadLineFor(notification) ?? notification.eventType;
  const isAssignment = notification.eventType === "JUDGE_ASSIGNED" && caseId !== null;

  return {
    serverId: notification.serverId,
    kind: isAssignment ? (opensThread ? "CASE_THREAD" : "ASSIGNMENT_MESSAGE") : "NOTIFICATION",
    slot: isAssignment ? `case:${caseId}:assignment` : `notification:${notification.id}`,
    label: title ? `${lead}: ${title}` : lead,
    caseId,
    entityId: notification.id,
  };
}
