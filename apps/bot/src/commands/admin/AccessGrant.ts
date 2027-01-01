import { MessageFlags, userMention, type ChatInputCommandInteraction } from "discord.js";
import { ROLE_LABELS, type AccessRole } from "@court/core";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { resolveActorRole } from "../../lib/accessContext";

export default class AccessGrant extends SubCommand {
  readonly name = "доступ.выдать";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const target = interaction.options.getUser("пользователь", true);
    const role = interaction.options.getString("роль", true) as AccessRole;

    if (target.bot) {
      await interaction.editReply("Ботам доступ не выдаётся.");
      return;
    }

    const actorRole = await resolveActorRole(this.client, interaction);
    if (!actorRole) {
      await interaction.editReply("Выдавать доступ могут лидер, заместитель лидера.");
      return;
    }

    const result = await this.client.services.servers.grantRole({
      discordGuildId: interaction.guildId!,
      actorRole,
      actorUserId: interaction.user.id,
      targetDiscordUserId: target.id,
      targetUsername: target.username,
      role,
    });

    if (!result.granted) {
      await interaction.editReply(`Не удалось выдать доступ: ${result.reason}`);
      return;
    }

    this.client.logger.info(
      { guildId: interaction.guildId, target: target.id, role, by: interaction.user.id },
      "Выдан доступ",
    );

    await interaction.editReply(
      `${userMention(target.id)} — роль **${ROLE_LABELS[role]}**.\n` +
        "Вход в панель — через Discord на странице панели.",
    );
  }
}
