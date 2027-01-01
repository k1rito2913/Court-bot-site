import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { findPosition, positionNotFound } from "../../lib/staffLookup";
import { auditCommand } from "../../lib/audit";

export default class StaffGroupDelete extends SubCommand {
  readonly name = "состав.группа.удалить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const requested = interaction.options.getString("должность", true);
    const positions = await this.client.services.staff.listPositions(server.id);
    const target = findPosition(positions, requested);

    if (!target) {
      await interaction.editReply(positionNotFound(positions, requested));
      return;
    }

    await this.client.services.staff.deletePosition(target.id);
    await this.client.services.sync.staffChanged(server.id);
    await auditCommand(this.client, interaction, server.id, {
      action: "POSITION_DELETED",
      entity: "position",
      entityId: target.id,
      summary: `Удалена должность «${target.name}»${target.members.length ? ` (сотрудников в ней: ${target.members.length})` : ""}`,
      before: { name: target.name, members: target.members.length },
    });

    await interaction.editReply(
      `Должность **${target.name}** удалена. Сотрудники (${target.members.length}) остались ` +
        "в окружении, история назначений сохранена.",
    );
  }
}
