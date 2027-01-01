import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveSection } from "../../lib/parserSection";
import { auditCommand } from "../../lib/audit";

export default class ParserDisable extends SubCommand {
  readonly name = "парсер.выключить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const resolved = await resolveSection(this.client, interaction);
    if (!resolved) return;

    await this.client.services.parser.setEnabled(resolved.section.id, false);
    await auditCommand(this.client, interaction, resolved.serverId, {
      action: "PARSER_DISABLED",
      entity: "parser",
      entityId: resolved.section.id,
      summary: `Парсер «${resolved.section.name}» выключен`,
      before: { isEnabled: resolved.section.isEnabled },
      after: { isEnabled: false },
    });

    await interaction.editReply(
      `Раздел **${resolved.section.name}** выключен. Уже найденные иски остаются на месте.`,
    );
  }
}
