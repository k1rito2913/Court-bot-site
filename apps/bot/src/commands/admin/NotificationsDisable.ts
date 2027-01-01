import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { labelForEventType } from "../../lib/eventTypes";
import { auditCommand } from "../../lib/audit";

export default class NotificationsDisable extends SubCommand {
  readonly name = "уведомления.выключить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const eventType = interaction.options.getString("событие", true);
    await this.client.services.notifications.setEnabled(server.id, eventType, false);

    await auditCommand(this.client, interaction, server.id, {
      action: "NOTIFICATION_SETTING_UPDATED",
      entity: "notifications",
      entityId: eventType,
      summary: `Уведомление «${labelForEventType(eventType)}» выключено`,
      after: { isEnabled: false },
    });

    await interaction.editReply(
      `**${labelForEventType(eventType)}** отключено. События продолжат записываться в историю иска, но в Discord не пойдут.`,
    );
  }
}
