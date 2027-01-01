import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveSection } from "../../lib/parserSection";
import { auditCommand } from "../../lib/audit";

export default class ParserSectionUrl extends SubCommand {
  readonly name = "парсер.ссылка";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const resolved = await resolveSection(this.client, interaction);
    if (!resolved) return;

    const raw = interaction.options.getString("url", true).trim();

    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      await interaction.editReply(
        "Это не похоже на адрес. Пример: `https://forum.example.com/forums/sud.123/`",
      );
      return;
    }

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      await interaction.editReply("Поддерживаются только http и https.");
      return;
    }

    await this.client.services.parser.setSectionUrl(resolved.section.id, url.toString());
    await auditCommand(this.client, interaction, resolved.serverId, {
      action: "PARSER_UPDATED",
      entity: "parser",
      entityId: resolved.section.id,
      summary: `Парсер «${resolved.section.name}»: раздел ${resolved.section.sectionUrl} → ${url.toString()}`,
      before: { sectionUrl: resolved.section.sectionUrl },
      after: { sectionUrl: url.toString() },
    });

    await interaction.editReply(
      `**${resolved.section.name}** теперь смотрит на ${url.toString()}\nПроверьте связь: \`/парсер тест\`.`,
    );
  }
}
