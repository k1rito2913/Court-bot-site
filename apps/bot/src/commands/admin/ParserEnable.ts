import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveSection } from "../../lib/parserSection";
import { auditCommand } from "../../lib/audit";

export default class ParserEnable extends SubCommand {
  readonly name = "парсер.включить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const resolved = await resolveSection(this.client, interaction);
    if (!resolved) return;

    const { section } = resolved;

    if (section.isEnabled) {
      await interaction.editReply(`Раздел **${section.name}** уже включён.`);
      return;
    }

    await this.client.services.parser.setEnabled(section.id, true);
    await auditCommand(this.client, interaction, resolved.serverId, {
      action: "PARSER_ENABLED",
      entity: "parser",
      entityId: section.id,
      summary: `Парсер «${section.name}» включён`,
      before: { isEnabled: false },
      after: { isEnabled: true },
    });
    this.client.logger.info({ sectionId: section.id, by: interaction.user.id }, "Раздел включён");

    await interaction.editReply(
      `Раздел **${section.name}** включён. Проверка каждые ${Math.round(section.intervalSeconds / 60)} мин.\n` +
        "Расписание воркера обновится в течение минуты. Первую проверку можно не ждать: `/парсер запустить`.",
    );
  }
}
