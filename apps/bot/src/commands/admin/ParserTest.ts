import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveSection } from "../../lib/parserSection";
import { auditCommand } from "../../lib/audit";

export default class ParserTest extends SubCommand {
  readonly name = "парсер.тест";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const resolved = await resolveSection(this.client, interaction);
    if (!resolved) return;

    const { section } = resolved;
    const result = await this.client.services.parser.testConnection(section.id);
    await auditCommand(this.client, interaction, resolved.serverId, {
      action: "PARSER_TESTED",
      entity: "parser",
      entityId: section.id,
      summary: `Проверка парсера «${section.name}»: ${result.ok ? `связь есть, тем найдено ${result.threadsDetected}` : `ошибка — ${result.message}`}`,
      after: result,
    });

    await interaction.editReply(
      result.ok
        ? `**${section.name}** — связь есть. ${result.message}. Ответ за ${result.durationMs} мс.` +
            (section.isEnabled ? "" : "\nРаздел выключен. Включить: `/парсер включить`.")
        : `**${section.name}** — подключиться не удалось: ${result.message}`,
    );
  }
}
