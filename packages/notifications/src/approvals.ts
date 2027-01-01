import {
  CHANNEL_BINDING,
  ROLE_BINDING,
  supervisorRoleIds,
  type CaseCardRepository,
  type CaseInfoRepository,
  type ChannelBindingRepository,
  type RoleBindingRepository,
} from "@court/core";
import type { Logger } from "@court/shared";
import {
  buildApprovalEmbed,
  buildDecisionMessage,
  type ApprovalView,
} from "./embeds/approval.embed";

type ApprovalInput = Omit<ApprovalView, "inThread"> & { caseId?: string };

// Место сообщения, отправленного вебхуком: правится через вебхук, а не ботом.
export const WEBHOOK_LOCATION = "webhook";
import type { MessageDelivery } from "./delivery";

export interface ApprovalMessengerDeps {
  delivery: MessageDelivery;
  bindings: ChannelBindingRepository;
  roles: RoleBindingRepository;
  cases: CaseCardRepository;
  caseInfo?: CaseInfoRepository;
  logger: Logger;
}

// Сообщения о подтверждении решений.
export class ApprovalMessenger {
  constructor(private readonly deps: ApprovalMessengerDeps) {}

  async requestDecision(
    serverId: string,
    view: ApprovalInput,
  ): Promise<{ channelId: string; messageId: string } | null> {
    const thread = view.caseId ? await this.threadFor(view.caseId) : null;
    const roleIds = await supervisorRoleIds(this.deps.roles, serverId);
    const mentions = roleIds.map((id) => `<@&${id}>`).join(" ");
    const pending = !view.decision && !view.cancelled;

    // Ветки бота нет, а запасной канал задан вебхуком: без кнопок, решают в панели.
    const binding = thread ? null : await this.deps.bindings.get(serverId, CHANNEL_BINDING.approvals);
    if (binding?.webhookUrl && this.deps.delivery.sendToWebhook) {
      const sent = await this.deps.delivery.sendToWebhook(
        binding.webhookUrl,
        buildApprovalEmbed({ ...view, inThread: false }, { includeButtons: false }),
        pending ? [mentions, "Требуется подтверждение решения — подтвердите в панели, раздел «Обращения»"].filter(Boolean).join(" — ") : undefined,
      );
      if (!sent.ok || !sent.messageId) {
        this.deps.logger.warn({ serverId, error: sent.error }, "Не удалось отправить запрос на подтверждение через вебхук");
        return null;
      }
      return { channelId: WEBHOOK_LOCATION, messageId: sent.messageId };
    }

    const channelId = thread ?? binding?.channelId ?? null;
    if (!channelId) return null;
    const result = await this.deps.delivery.send(
      channelId,
      buildApprovalEmbed({ ...view, inThread: thread !== null }),
      pending && mentions ? mentions : undefined,
      undefined,
      {
        track: {
          serverId,
          kind: "APPROVAL_REQUEST",
          slot: `approval:${view.approvalId}`,
          label: `Подтверждение решения «${view.statusName}»: ${view.caseTitle}`,
          caseId: view.caseId ?? null,
          entityId: view.approvalId,
        },
      },
    );

    if (!result.ok || !result.messageId) {
      this.deps.logger.warn(
        { serverId, error: result.error },
        "Не удалось отправить запрос на подтверждение",
      );
      return null;
    }

    return { channelId, messageId: result.messageId };
  }

  async settle(
    location: { channelId: string | null; messageId: string | null; serverId?: string },
    view: ApprovalInput,
  ): Promise<void> {
    if (!location.channelId || !location.messageId) return;

    if (location.channelId === WEBHOOK_LOCATION) {
      const binding = location.serverId ? await this.deps.bindings.get(location.serverId, CHANNEL_BINDING.approvals) : null;
      if (binding?.webhookUrl && this.deps.delivery.editWebhookMessage) {
        await this.deps.delivery.editWebhookMessage(binding.webhookUrl, location.messageId, buildApprovalEmbed({ ...view, inThread: false }, { includeButtons: false }));
      }
      return;
    }

    const thread = view.caseId ? await this.threadFor(view.caseId) : null;

    await this.deps.delivery.edit(
      location.channelId,
      location.messageId,
      buildApprovalEmbed({ ...view, inThread: thread === location.channelId }),
    );
  }

  // Канал решений.
  async announce(serverId: string, caseId: string, statusName: string): Promise<void> {
    const binding = await this.deps.bindings.get(serverId, CHANNEL_BINDING.decisions);
    const webhookUrl = binding?.webhookUrl ?? null;
    const channelId = binding?.channelId ?? null;
    if (!channelId && !webhookUrl) return;

    const card = await this.deps.cases.getCard(caseId);
    if (!card) return;

    const roleIds = await this.deps.roles.get(serverId, ROLE_BINDING.decisions);
    const text = buildDecisionMessage({ caseUrl: card.url, statusName, roleIds });

    // Через вебхук — без отслеживания: бот такое сообщение не правит.
    const result =
      webhookUrl && this.deps.delivery.sendToWebhook
        ? await this.deps.delivery.sendToWebhook(webhookUrl, [], text)
        : channelId
          ? await this.deps.delivery.sendText(channelId, text, {
              track: {
                serverId,
                kind: "DECISION_ANNOUNCEMENT",
                label: `Отпись в канал решений «${statusName}»: ${card.title}`,
                caseId,
              },
            })
          : { ok: false, error: "отправка через вебхук недоступна" };

    if (!result.ok) {
      this.deps.logger.warn(
        { serverId, caseId, error: result.error },
        "Не удалось опубликовать решение в канал решений",
      );
    }
  }

  // Пинг ролей по статусу.
  async pingStatusRoles(caseId: string, roleIds: string[], statusName: string): Promise<void> {
    if (roleIds.length === 0) return;

    const card = await this.deps.cases.getCard(caseId);
    if (!card) return;

    const channelId = (await this.threadFor(caseId)) ?? card.embedChannelId;
    if (!channelId) return;

    const tags = roleIds.map((id) => `<@&${id}>`).join(" ");
    const result = await this.deps.delivery.sendText(
      channelId,
      `${tags}\n${card.url} — ${statusName}.`,
      {
        track: {
          serverId: card.serverId,
          kind: "STATUS_PING",
          label: `Пинг ролей статуса «${statusName}»: ${card.title}`,
          caseId,
        },
      },
    );

    if (!result.ok) {
      this.deps.logger.warn(
        { caseId, error: result.error },
        "Не удалось отправить пинг в ветку обращения",
      );
    }
  }

  private async threadFor(caseId: string): Promise<string | null> {
    const info = await this.deps.caseInfo?.getCaseInfo(caseId);
    return info?.assignmentChannelId ?? null;
  }
}
