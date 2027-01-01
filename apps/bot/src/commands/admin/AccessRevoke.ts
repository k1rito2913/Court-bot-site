import { MessageFlags, userMention, type ChatInputCommandInteraction } from "discord.js";
import { ROLE_LABELS } from "@court/core";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { resolveActorRole } from "../../lib/accessContext";

// /доступ забрать
export default class AccessRevoke extends SubCommand {
  readonly name = "доступ.забрать";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const target = interaction.options.getUser("пользователь", true);
    const actorRole = await resolveActorRole(this.client, interaction);
    if (!actorRole) {
      await interaction.editReply("Забирать доступ могут лидер, заместитель лидера.");
      return;
    }

    const result = await this.client.services.servers.revokeAccess({
      discordGuildId: interaction.guildId!,
      actorRole,
      actorUserId: interaction.user.id,
      targetDiscordUserId: target.id,
    });

    if (!result.revoked) {
      await interaction.editReply(`Не удалось забрать доступ: ${result.reason}`);
      return;
    }
    await interaction.editReply(
      `У ${userMention(target.id)} забран доступ${result.role ? ` «${ROLE_LABELS[result.role]}»` : ""}. Пользователь удалён из списка доступов.`,
    );
  }
}
