import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { auditCommand } from "../../lib/audit";

export default class StaffGroupCreate extends SubCommand {
  readonly name = "состав.группа.создать";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const name = interaction.options.getString("название", true).trim();
    const sortOrder = interaction.options.getInteger("порядок") ?? undefined;

    const position = await this.client.services.staff.createPosition(server.id, name, sortOrder);
    await this.client.services.sync.staffChanged(server.id);
    await auditCommand(this.client, interaction, server.id, {
      action: "POSITION_CREATED",
      entity: "position",
      entityId: position.id,
      summary: `Создана должность «${position.name}»`,
      after: { name: position.name, sortOrder: sortOrder ?? null },
    });

    await interaction.editReply(
      `Должность **${position.name}** создана. Добавьте сотрудников: \`/состав добавить\`.`,
    );
  }
}
