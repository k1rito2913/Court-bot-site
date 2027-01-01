import { MessageFlags, channelMention, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { labelForEventType } from "../../lib/eventTypes";
import { auditCommand, channelLabel } from "../../lib/audit";

export default class NotificationsChannel extends SubCommand {
  readonly name = "уведомления.канал";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const eventType = interaction.options.getString("событие", true);
    const channel = interaction.options.getChannel("канал", true);

    const permissions = interaction.guild?.members.me
      ? interaction.guild.channels.cache.get(channel.id)?.permissionsFor(interaction.guild.members.me)
      : null;

    if (permissions && !permissions.has("SendMessages")) {
      await interaction.editReply(
        `У бота нет права писать в ${channelMention(channel.id)}. Выдайте доступ и повторите.`,
      );
      return;
    }

    const before = (await this.client.services.notifications.list(server.id)).find((s) => s.eventType === eventType);
    await this.client.services.notifications.setChannel(server.id, eventType, channel.id);
    await this.client.services.notifications.setEnabled(server.id, eventType, true);

    await auditCommand(this.client, interaction, server.id, {
      action: "NOTIFICATION_SETTING_UPDATED",
      entity: "notifications",
      entityId: eventType,
      summary:
        `Уведомление «${labelForEventType(eventType)}»: канал ${channelLabel(interaction, before?.channelId)} → ${channelLabel(interaction, channel.id)}` +
        (before && !before.isEnabled ? ", включено" : ""),
      before: before ? { channelId: before.channelId, isEnabled: before.isEnabled } : undefined,
      after: { channelId: channel.id, isEnabled: true },
    });

    await interaction.editReply(
      `**${labelForEventType(eventType)}** → ${channelMention(channel.id)}`,
    );
  }
}
