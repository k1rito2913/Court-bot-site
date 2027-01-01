import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveSection } from "../../lib/parserSection";
import { auditCommand } from "../../lib/audit";

export default class ParserRun extends SubCommand {
  readonly name = "парсер.запустить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const resolved = await resolveSection(this.client, interaction);
    if (!resolved) return;

    const { section } = resolved;
    const result = await this.client.services.parser.requestRun(section.id, interaction.user.id);

    await auditCommand(this.client, interaction, resolved.serverId, {
      action: "PARSER_RUN_REQUESTED",
      entity: "parser",
      entityId: section.id,
      summary: result.ok
        ? `Ручной запуск парсера «${section.name}»`
        : `Ручной запуск парсера «${section.name}» отклонён: ${result.reason ?? "—"}`,
      after: { ok: result.ok, reason: result.reason ?? null },
    });

    if (!result.ok) {
      await interaction.editReply(`Запуск невозможен: ${result.reason}`);
      return;
    }

    await interaction.editReply(
      `**${section.name}** — проверка поставлена в очередь. Результат появится в \`/парсер список\` через несколько секунд.` +
        (section.isEnabled
          ? ""
          : "\nРаздел выключен, поэтому это разовый прогон. Для регулярных проверок: `/парсер включить`."),
    );
  }
}
