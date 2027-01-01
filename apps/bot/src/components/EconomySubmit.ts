import {
  MessageFlags,
  type ContainerBuilder,
  type ModalSubmitInteraction,
} from "discord.js";
import { parseParole, parseRehabilitation } from "@court/core";
import { buildParolePostEmbed, buildRehabilitationPostEmbed } from "@court/notifications";
import type { ComponentHandler, ComponentInteraction } from "../base/types";
import type { CourtClient } from "../client/CourtClient";
import {
  PAROLE_FIELD,
  PAROLE_MODAL_PREFIX,
  REHABILITATION_FIELD,
  REHABILITATION_MODAL_PREFIX,
} from "../lib/economyModals";

const employeeName = (interaction: ModalSubmitInteraction): string => {
  const member = interaction.member;

  const nickname =
    member && "displayName" in member
      ? member.displayName
      : (interaction.user.globalName ?? interaction.user.username);

  return nickname.slice(0, 100);
};

abstract class EconomySubmit implements ComponentHandler {
  abstract readonly prefix: string;

  protected abstract handle(
    interaction: ModalSubmitInteraction,
    client: CourtClient,
    serverId: string,
    memberId: string,
  ): Promise<void>;

  async execute(
    interaction: ComponentInteraction,
    _args: string[],
    client: CourtClient,
  ): Promise<void> {
    if (!interaction.isModalSubmit()) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (!interaction.guildId) {
      await interaction.editReply("Команду нужно выполнить на сервере.");
      return;
    }

    const server = await client.services.servers.getByGuildId(interaction.guildId);
    if (!server) {
      await interaction.editReply("Сервер не зарегистрирован в системе.");
      return;
    }

    const member = await client.services.caseAdmin.findMemberByDiscordId(server.id, interaction.user.id);
    if (!member) {
      await interaction.editReply("Вас нет в составе — заявку оформить нельзя.");
      return;
    }

    await this.handle(interaction, client, server.id, member.memberId);
  }

  // Запись видна только в журнале среды разработчика: история правок заявки читает другой объект.
  protected async recordCreated(
    interaction: ModalSubmitInteraction,
    client: CourtClient,
    serverId: string,
    entry: { id: string; title: string; subjectNickname: string; amount: number },
  ): Promise<void> {
    await client.services.audit({
      serverId,
      actorDiscordId: interaction.user.id,
      actorUsername: interaction.user.username,
      actorGlobalName: interaction.user.globalName,
      actorRole: null,
      isDeveloper: client.isDeveloper(interaction.user.id),
      action: "submission.create",
      entity: "submission",
      entityId: entry.id,
      summary: `${entry.title}: оформлена заявка на ${entry.subjectNickname}, сумма $${(entry.amount / 100).toLocaleString("ru-RU")}`.slice(0, 500),
      after: { type: entry.title, subjectNickname: entry.subjectNickname, amount: entry.amount },
    });
  }

  // Публикация заявки.
  protected async publish(
    client: CourtClient,
    table: "legal_rehabilitations" | "paroles",
    id: string,
    threadId: string | null,
    container: ContainerBuilder,
    artifact: { serverId: string; label: string },
  ): Promise<string> {
    if (!threadId) {
      return "Ветка для публикации не настроена — заявка сохранена, опубликуйте вручную.";
    }

    try {
      const channel = await client.channels.fetch(threadId);

      if (!channel || !channel.isTextBased() || !("send" in channel)) {
        return "Настроенная ветка недоступна — заявка сохранена.";
      }

      const message = await channel.send({
        components: [container],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] },
      });

      await client.services.economy.rememberThread(
        table,
        id,
        { channelId: message.channelId, threadId, messageId: message.id },
        {
          ...artifact,
          body: { components: [container.toJSON()], flags: MessageFlags.IsComponentsV2, allowed_mentions: { parse: [] } },
        },
      );

      return `Заявка оформлена: ${message.url}`;
    } catch (error) {
      client.services.journal.error("Не удалось опубликовать заявку", {
        err: String(error),
        table,
        id,
      });

      return "Заявка сохранена, но опубликовать её не удалось — проверьте права бота в ветке.";
    }
  }
}

export class RehabilitationSubmit extends EconomySubmit {
  readonly prefix = REHABILITATION_MODAL_PREFIX;

  protected async handle(
    interaction: ModalSubmitInteraction,
    client: CourtClient,
    serverId: string,
    memberId: string,
  ): Promise<void> {
    const parsed = parseRehabilitation(
      {
        subjectNickname: interaction.fields.getTextInputValue(REHABILITATION_FIELD.subjectNickname),
        subjectPassport: interaction.fields.getTextInputValue(REHABILITATION_FIELD.subjectPassport),
        amount: interaction.fields.getTextInputValue(REHABILITATION_FIELD.amount),
        documentUrl: interaction.fields.getTextInputValue(REHABILITATION_FIELD.documentUrl),
      },
      employeeName(interaction),
    );

    if (!parsed.ok) {
      await interaction.editReply(parsed.reason);
      return;
    }

    const result = await client.services.economy.submitRehabilitation({
      serverId,
      memberId,
      submittedBy: { discordUserId: interaction.user.id, username: interaction.user.username },
      interactionId: interaction.id,
      data: parsed.value,
    });

    if (!result.created && (await client.services.economy.isPublished("legal_rehabilitations", result.id))) {
      await interaction.editReply("Эта заявка уже была оформлена — повтор не создан.");
      return;
    }

    if (result.created) {
      await this.recordCreated(interaction, client, serverId, {
        id: result.id,
        title: "Юридическая реабилитация",
        subjectNickname: parsed.value.subjectNickname,
        amount: parsed.value.amount,
      });
    }

    const container = buildRehabilitationPostEmbed({
      submittedByDiscordId: interaction.user.id,
      submittedByName: parsed.value.employeeNickname,
      subjectNickname: parsed.value.subjectNickname,
      subjectPassport: parsed.value.subjectPassport,
      amountCents: parsed.value.amount,
      documentUrl: parsed.value.documentUrl,
      createdAt: new Date(),
    });

    const channels = await client.services.economy.channels(serverId);

    await interaction.editReply(
      await this.publish(client, "legal_rehabilitations", result.id, channels.rehabilitationThreadId, container, {
        serverId,
        label: `Юридическая реабилитация: ${parsed.value.subjectNickname}`,
      }),
    );
  }
}

export class ParoleSubmit extends EconomySubmit {
  readonly prefix = PAROLE_MODAL_PREFIX;

  protected async handle(
    interaction: ModalSubmitInteraction,
    client: CourtClient,
    serverId: string,
    memberId: string,
  ): Promise<void> {
    const parsed = parseParole(
      {
        subjectNickname: interaction.fields.getTextInputValue(PAROLE_FIELD.subjectNickname),
        subjectPassport: interaction.fields.getTextInputValue(PAROLE_FIELD.subjectPassport),
        articles: interaction.fields.getTextInputValue(PAROLE_FIELD.articles),
        amount: interaction.fields.getTextInputValue(PAROLE_FIELD.amount),
        documentUrl: interaction.fields.getTextInputValue(PAROLE_FIELD.documentUrl),
      },
      employeeName(interaction),
    );

    if (!parsed.ok) {
      await interaction.editReply(parsed.reason);
      return;
    }

    const result = await client.services.economy.submitParole({
      serverId,
      memberId,
      submittedBy: { discordUserId: interaction.user.id, username: interaction.user.username },
      interactionId: interaction.id,
      data: parsed.value,
    });

    if (!result.created && (await client.services.economy.isPublished("paroles", result.id))) {
      await interaction.editReply("Эта заявка уже была оформлена — повтор не создан.");
      return;
    }

    if (result.created) {
      await this.recordCreated(interaction, client, serverId, {
        id: result.id,
        title: "УДО",
        subjectNickname: parsed.value.subjectNickname,
        amount: parsed.value.amount,
      });
    }

    const container = buildParolePostEmbed({
      submittedByDiscordId: interaction.user.id,
      submittedByName: parsed.value.employeeNickname,
      subjectNickname: parsed.value.subjectNickname,
      subjectPassport: parsed.value.subjectPassport,
      articles: parsed.value.articles,
      amountCents: parsed.value.amount,
      documentUrl: parsed.value.documentUrl,
      createdAt: new Date(),
    });

    const channels = await client.services.economy.channels(serverId);

    await interaction.editReply(
      await this.publish(client, "paroles", result.id, channels.paroleThreadId, container, {
        serverId,
        label: `УДО: ${parsed.value.subjectNickname}`,
      }),
    );
  }
}

export default [new RehabilitationSubmit(), new ParoleSubmit()];
