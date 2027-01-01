import { MessageFlags, channelMention, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { auditCommand, channelLabel } from "../../lib/audit";

export default class NotificationsAll extends SubCommand {
  readonly name = "уведомления.все";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const channel = interaction.options.getChannel("канал", true);
    const before = await this.client.services.notifications.list(server.id);
    const updated = await this.client.services.notifications.setChannelForAll(server.id, channel.id);

    await auditCommand(this.client, interaction, server.id, {
      action: "NOTIFICATIONS_CHANNEL_SET_ALL",
      entity: "notifications",
      summary: `Все уведомления (${updated}) направлены в ${channelLabel(interaction, channel.id)}`,
      before: { channels: Object.fromEntries(before.map((s) => [s.eventType, s.channelId])) },
      after: { channelId: channel.id },
    });

    await interaction.editReply(
      `Все типы событий (${updated}) направлены в ${channelMention(channel.id)}.\n` +
        "Разнести их по разным каналам можно командой `/уведомления канал` или в веб-панели.",
    );
  }
}
