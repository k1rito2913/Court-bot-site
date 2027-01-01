import type { ContainerBuilder } from "discord.js";
import {
  CHANNEL_BINDING,
  forumStatusTag,
  planForumTags,
  type ForumCaseState,
  type ArtifactTrack,
  type CaseCardRepository,
  type CaseInfoRepository,
  type ChannelBindingRepository,
  type StaffBoardRepository,
  type WorkloadRepository,
} from "@court/core";
import type { Logger } from "@court/shared";
import { buildCaseInfoEmbed } from "./embeds/caseInfo.embed";
import { buildStaffEmbeds } from "./embeds/staff.embed";
import { buildWorkloadEmbed } from "./embeds/workload.embed";
import type { MessageDelivery } from "./delivery";

export interface DiscordSyncDeps {
  delivery: MessageDelivery;
  bindings: ChannelBindingRepository;
  staff: StaffBoardRepository;
  workload: WorkloadRepository;
  cases: CaseCardRepository;
  caseInfo: CaseInfoRepository;
  caseCommandId?: string | null;
  logger: Logger;
}

// Синхронизация с Discord.
export class DiscordSync {
  constructor(private readonly deps: DiscordSyncDeps) {}

  async staffChanged(serverId: string): Promise<void> {
    await Promise.all([this.refreshStaffBoard(serverId), this.refreshWorkloadBoard(serverId)]);
  }

  async caseChanged(caseId: string): Promise<void> {
    const view = await this.deps.cases.getCard(caseId);
    if (!view) return;

    await Promise.all([this.refreshCaseInfo(caseId), this.refreshWorkloadBoard(view.serverId)]);
  }

  // Карточка дела в сообщении о назначении.
  async refreshCaseInfo(caseId: string): Promise<void> {
    const info = await this.deps.caseInfo.getCaseInfo(caseId);
    if (!info?.assignmentChannelId || !info.assignmentMessageId) return;

    // Сообщение ещё в очереди, не правим.
    if (await this.assignmentQueued(caseId)) return;

    const result = await this.deps.delivery.replaceEmbed(
      info.assignmentChannelId,
      info.assignmentMessageId,
      1,
      buildCaseInfoEmbed(info, this.deps.caseCommandId),
    );

    if (result.ok) {
      await this.syncForumTags(caseId, info.assignmentChannelId, info);
      return;
    }

    if (result.error === "discord:10008" || result.error === "discord:10003") {
      await this.deps.caseInfo.forgetAssignmentMessage(caseId);
      this.deps.logger.info(
        { caseId, error: result.error },
        "Сообщение о назначении не найдено — указатель на него забыт",
      );
      return;
    }

    this.deps.logger.warn(
      { caseId, error: result.error },
      "Не удалось обновить карточку дела в сообщении о назначении",
    );
  }

  // Тег ветки.
  private async syncForumTags(
    caseId: string,
    threadId: string,
    info: { statusState?: ForumCaseState["status"]; hearingAt: Date | null },
  ): Promise<void> {
    const { delivery, logger } = this.deps;
    if (!delivery.readForumThread || !delivery.setThreadTags || info.statusState === undefined) return;

    try {
      const read = await delivery.readForumThread(threadId);
      if (!read.ok) {
        logger.warn({ caseId, threadId, error: read.error }, "Не удалось прочитать теги ветки обращения");
        return;
      }
      if (!read.thread) return;

      const next = planForumTags({
        available: read.thread.availableTags,
        applied: read.thread.appliedTags,
        statusTag: forumStatusTag({ status: info.statusState, hearingAt: info.hearingAt }),
      });
      if (!next) return;

      const result = await delivery.setThreadTags(threadId, next, { archived: read.thread.archived });
      if (!result.ok) logger.warn({ caseId, threadId, error: result.error }, "Не удалось поставить теги ветке обращения");
    } catch (err) {
      logger.warn({ caseId, threadId, err: String(err) }, "Не удалось обновить теги ветки обращения");
    }
  }

  private async assignmentQueued(caseId: string): Promise<boolean> {
    try {
      return (await this.deps.caseInfo.hasQueuedAssignment?.(caseId)) ?? false;
    } catch (err) {
      this.deps.logger.warn(
        { caseId, err: String(err) },
        "Не удалось проверить очередь сообщений о назначении",
      );
      return false;
    }
  }

  async refreshStaffBoard(serverId: string): Promise<void> {
    await this.refreshBoard(serverId, CHANNEL_BINDING.staffBoard, async () =>
      buildStaffEmbeds({ positions: await this.deps.staff.listPositions(serverId) }),
    );
  }

  async refreshWorkloadBoard(serverId: string): Promise<void> {
    await this.refreshBoard(serverId, CHANNEL_BINDING.workloadBoard, async () =>
      buildWorkloadEmbed(await this.deps.workload.listActive(serverId)),
    );
  }

  async bindBoard(serverId: string, key: string, channelId: string): Promise<void> {
    const previous = await this.deps.bindings.get(serverId, key);
    await this.deps.bindings.set(serverId, key, channelId);

    const reuse = previous?.channelId === channelId ? previous.messageId : null;
    const embed = await this.boardEmbed(serverId, key);
    if (!embed) return;

    const messageId = await this.upsert(channelId, reuse, embed, boardTrack(serverId, key));
    if (messageId) await this.deps.bindings.rememberMessage(serverId, key, messageId);
  }

  // Доска через вебхук: публикуем заново, дальше правим этим же вебхуком.
  async bindBoardWebhook(serverId: string, key: string, webhookUrl: string): Promise<void> {
    if (!this.deps.bindings.setWebhook) throw new Error("Хранилище привязок не поддерживает вебхуки");
    await this.deps.bindings.setWebhook(serverId, key, webhookUrl);
    const embed = await this.boardEmbed(serverId, key);
    if (!embed) return;
    const messageId = await this.upsertViaWebhook(webhookUrl, null, embed);
    if (messageId) await this.deps.bindings.rememberMessage(serverId, key, messageId);
  }

  // Удалённое сообщение бота.
  async messageDeleted(serverId: string, messageId: string): Promise<boolean> {
    for (const key of [CHANNEL_BINDING.staffBoard, CHANNEL_BINDING.workloadBoard]) {
      const binding = await this.deps.bindings.get(serverId, key);
      if (binding?.messageId !== messageId) continue;

      await this.deps.bindings.rememberMessage(serverId, key, null);
      await this.refreshBoard(serverId, key, () => this.requireBoardEmbed(serverId, key));
      return true;
    }

    const forgotten = await this.deps.cases.forgetEmbedByMessage(messageId);
    if (!forgotten) return false;

    await this.deps.cases.suppressCard(forgotten.caseId);
    return true;
  }

  async publishCaseCard(caseId: string): Promise<string | null> {
    await this.refreshCaseInfo(caseId);
    return null;
  }

  async restoreBoard(serverId: string, key: string): Promise<string | null> {
    const binding = await this.deps.bindings.get(serverId, key);
    if (!binding?.channelId && !binding?.webhookUrl) return null;

    await this.deps.bindings.rememberMessage(serverId, key, null);
    const embed = await this.boardEmbed(serverId, key);
    if (!embed) return null;

    const messageId = binding.webhookUrl
      ? await this.upsertViaWebhook(binding.webhookUrl, null, embed)
      : await this.upsert(binding.channelId!, null, embed, boardTrack(serverId, key));
    if (messageId) await this.deps.bindings.rememberMessage(serverId, key, messageId);
    return messageId;
  }

  async caseRemoved(input: {
    serverId: string;
    embedChannelId: string | null;
    embedMessageId: string | null;
  }): Promise<void> {
    if (input.embedChannelId && input.embedMessageId) {
      await this.deps.delivery.remove(input.embedChannelId, input.embedMessageId);
    }
    await this.refreshWorkloadBoard(input.serverId);
  }

  private async refreshBoard(
    serverId: string,
    key: string,
    build: () => Promise<ContainerBuilder | ContainerBuilder[]>,
  ): Promise<void> {
    const binding = await this.deps.bindings.get(serverId, key);
    if (!binding?.channelId && !binding?.webhookUrl) return;

    const messageId = binding.webhookUrl
      ? await this.upsertViaWebhook(binding.webhookUrl, binding.messageId, await build())
      : await this.upsert(binding.channelId!, binding.messageId, await build(), boardTrack(serverId, key));
    if (messageId && messageId !== binding.messageId) {
      await this.deps.bindings.rememberMessage(serverId, key, messageId);
    }
  }

  private async boardEmbed(serverId: string, key: string): Promise<ContainerBuilder | ContainerBuilder[] | null> {
    if (key === CHANNEL_BINDING.staffBoard) {
      return buildStaffEmbeds({ positions: await this.deps.staff.listPositions(serverId) });
    }
    if (key === CHANNEL_BINDING.workloadBoard) {
      return buildWorkloadEmbed(await this.deps.workload.listActive(serverId));
    }
    return null;
  }

  private async requireBoardEmbed(serverId: string, key: string): Promise<ContainerBuilder | ContainerBuilder[]> {
    const embed = await this.boardEmbed(serverId, key);
    if (!embed) throw new Error(`Неизвестная доска: ${key}`);
    return embed;
  }

  // То же через вебхук: правим своё сообщение, а если его удалили — публикуем заново.
  private async upsertViaWebhook(
    webhookUrl: string,
    messageId: string | null,
    embed: ContainerBuilder | ContainerBuilder[],
  ): Promise<string | null> {
    const { delivery, logger } = this.deps;
    if (!delivery.sendToWebhook || !delivery.editWebhookMessage) return null;

    if (messageId) {
      const edited = await delivery.editWebhookMessage(webhookUrl, messageId, embed);
      if (edited.ok) return messageId;
      if (edited.retryable) {
        logger.warn({ messageId, error: edited.error }, "Discord недоступен, доска через вебхук не обновлена");
        return null;
      }
    }

    const sent = await delivery.sendToWebhook(webhookUrl, embed);
    if (sent.ok) return sent.messageId;
    logger.warn({ error: sent.error }, "Не удалось опубликовать доску через вебхук");
    return null;
  }

  // Правка или новое сообщение.
  private async upsert(
    channelId: string,
    messageId: string | null,
    embed: ContainerBuilder | ContainerBuilder[],
    track: ArtifactTrack | null = null,
  ): Promise<string | null> {
    if (messageId) {
      const edited = await this.deps.delivery.edit(channelId, messageId, embed);
      if (edited.ok) return messageId;

      if (edited.retryable) {
        this.deps.logger.warn(
          { channelId, messageId, error: edited.error },
          "Discord недоступен, сообщение не обновлено",
        );
        return null;
      }
    }

    const sent = await this.deps.delivery.send(channelId, embed, undefined, undefined, { track });
    if (sent.ok) return sent.messageId;

    this.deps.logger.warn({ channelId, error: sent.error }, "Не удалось опубликовать сообщение");
    return null;
  }
}

function boardTrack(serverId: string, key: string): ArtifactTrack | null {
  if (key === CHANNEL_BINDING.staffBoard) {
    return { serverId, kind: "STAFF_BOARD", slot: `binding:${key}`, label: "Доска состава" };
  }
  if (key === CHANNEL_BINDING.workloadBoard) {
    return { serverId, kind: "WORKLOAD_BOARD", slot: `binding:${key}`, label: "Доска занятости" };
  }
  return null;
}
