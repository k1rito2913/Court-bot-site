import { ChannelType, MessageFlags, channelMention, type ChatInputCommandInteraction } from "discord.js";
import { CHANNEL_BINDING } from "@court/core";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { auditCommand, channelLabel } from "../../lib/audit";

export default class StaffChannel extends SubCommand {
  readonly name = "состав.канал";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const channel = interaction.options.getChannel("канал", true);

    if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) {
      await interaction.editReply("Нужен текстовый канал.");
      return;
    }

    const previous = await this.client.services.bindings.get(server.id, CHANNEL_BINDING.staffBoard).catch(() => null);

    try {
      await this.client.services.sync.bindBoard(server.id, CHANNEL_BINDING.staffBoard, channel.id);
    } catch (err) {
      await interaction.editReply(
        `Не удалось опубликовать состав в ${channelMention(channel.id)}: ` +
          (err instanceof Error ? err.message : "неизвестная ошибка") +
          ". Проверьте права бота на отправку сообщений.",
      );
      return;
    }

    await auditCommand(this.client, interaction, server.id, {
      action: "CHANNEL_BOUND",
      entity: "channel_binding",
      entityId: CHANNEL_BINDING.staffBoard,
      summary:
        previous?.channelId && previous.channelId !== channel.id
          ? `Изменён канал для «Состав суда»: ${channelLabel(interaction, previous.channelId)} → ${channelLabel(interaction, channel.id)}`
          : `Назначен канал для «Состав суда»: ${channelLabel(interaction, channel.id)}`,
      before: previous ? { channelId: previous.channelId } : undefined,
      after: { channelId: channel.id },
    });

    await interaction.editReply(
      `Состав опубликован в ${channelMention(channel.id)} и будет обновляться автоматически при изменениях.`,
    );
  }
}
