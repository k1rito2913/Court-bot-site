import { MessageFlags, roleMention, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveSection } from "../../lib/parserSection";
import { auditCommand } from "../../lib/audit";

export default class ParserNotify extends SubCommand {
  readonly name = "парсер.уведомления";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const resolved = await resolveSection(this.client, interaction);
    if (!resolved) return;

    const role = interaction.options.getRole("роль");
    const label = interaction.options.getString("название")?.trim() || null;

    if (!role && !label) {
      const current = resolved.section;
      await interaction.editReply(
        `**${current.name}**\n` +
          `Канал: общий — уведомление «Новое обращение»\n` +
          `Роль: ${current.notifyMentions.length > 0 ? current.notifyMentions.join(", ") : "не указана"}\n` +
          `В тексте: «поступило новое обращение в ${current.displayName}»`,
      );
      return;
    }

    await this.client.services.parser.setNotification(resolved.section.id, {
      mentions: role ? [`role:${role.id}`] : undefined,
      displayName: label ?? undefined,
    });

    await auditCommand(this.client, interaction, resolved.serverId, {
      action: "PARSER_UPDATED",
      entity: "parser",
      entityId: resolved.section.id,
      summary:
        `Парсер «${resolved.section.name}»: ` +
        [
          role ? `роль для уведомлений → @${role.name}` : null,
          label ? `название в уведомлениях: ${resolved.section.displayName || "—"} → ${label}` : null,
        ]
          .filter(Boolean)
          .join(", "),
      before: { notifyMentions: resolved.section.notifyMentions, displayName: resolved.section.displayName },
      after: { ...(role ? { notifyMentions: [`role:${role.id}`] } : {}), ...(label ? { displayName: label } : {}) },
    });

    const parts = [
      role ? `роль ${roleMention(role.id)}` : null,
      label ? `название «${label}»` : null,
    ].filter(Boolean);

    await interaction.editReply(`**${resolved.section.name}** — обновлено: ${parts.join(", ")}.`);
  }
}
