import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveSection } from "../../lib/parserSection";
import { auditCommand } from "../../lib/audit";

export default class ParserInterval extends SubCommand {
  readonly name = "парсер.интервал";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const resolved = await resolveSection(this.client, interaction);
    if (!resolved) return;

    const minutes = interaction.options.getInteger("минуты", true);
    await this.client.services.parser.setInterval(resolved.section.id, minutes * 60);
    await auditCommand(this.client, interaction, resolved.serverId, {
      action: "PARSER_UPDATED",
      entity: "parser",
      entityId: resolved.section.id,
      summary: `Парсер «${resolved.section.name}»: интервал ${Math.round(resolved.section.intervalSeconds / 60)} мин → ${minutes} мин`,
      before: { intervalSeconds: resolved.section.intervalSeconds },
      after: { intervalSeconds: minutes * 60 },
    });

    await interaction.editReply(
      `**${resolved.section.name}** — интервал ${minutes} мин. Расписание воркера обновится в течение минуты.`,
    );
  }
}
