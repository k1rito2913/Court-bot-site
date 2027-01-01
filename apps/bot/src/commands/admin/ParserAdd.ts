import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { auditCommand } from "../../lib/audit";

export default class ParserAdd extends SubCommand {
  readonly name = "парсер.добавить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const name = interaction.options.getString("название", true).trim();
    const url = interaction.options.getString("url", true).trim();

    const result = await this.client.services.parser.add({
      serverId: server.id,
      name,
      sectionUrl: url,
    });

    if (!result.ok || !result.section) {
      await interaction.editReply(`Не удалось добавить раздел: ${result.reason}`);
      return;
    }

    await auditCommand(this.client, interaction, server.id, {
      action: "PARSER_ADDED",
      entity: "parser",
      entityId: result.section.id,
      summary: `Добавлен парсер «${result.section.name}»: ${result.section.sectionUrl}`,
      after: { name: result.section.name, sectionUrl: result.section.sectionUrl, baseUrl: result.section.baseUrl },
    });

    await interaction.editReply(
      `Раздел **${result.section.name}** добавлен и пока выключен.\n` +
        `${result.section.sectionUrl}\n\n` +
        "Дальше: `/парсер тест` — проверить связь, затем `/парсер включить`.",
    );
  }
}
