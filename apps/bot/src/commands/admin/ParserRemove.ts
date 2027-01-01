import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveSection } from "../../lib/parserSection";
import { auditCommand } from "../../lib/audit";

export default class ParserRemove extends SubCommand {
  readonly name = "парсер.удалить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const resolved = await resolveSection(this.client, interaction);
    if (!resolved) return;

    const { section } = resolved;
    const result = await this.client.services.parser.remove(section.id);
    await auditCommand(this.client, interaction, resolved.serverId, {
      action: "PARSER_DELETED",
      entity: "parser",
      entityId: section.id,
      summary: `Удалён парсер «${section.name}»: ${section.sectionUrl}`,
      before: {
        name: section.name,
        baseUrl: section.baseUrl,
        sectionUrl: section.sectionUrl,
        intervalSeconds: section.intervalSeconds,
        isEnabled: section.isEnabled,
        notifyMentions: section.notifyMentions,
        displayName: section.displayName,
      },
    });

    await interaction.editReply(
      `Раздел **${section.name}** удалён из отслеживания.\n` +
        `Найденные по нему обращения (${result.deletedCases}) сохранены — удаляется только настройка.`,
    );
  }
}
