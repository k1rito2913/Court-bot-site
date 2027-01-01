import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";

export default class WorkloadRefresh extends SubCommand {
  readonly name = "занятость.обновить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    await this.client.services.sync.staffChanged(server.id);
    await interaction.editReply("Доски состава и занятости обновлены.");
  }
}
