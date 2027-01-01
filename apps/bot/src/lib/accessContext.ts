import { PermissionsBitField, type ChatInputCommandInteraction } from "discord.js";
import type { AccessRole } from "@court/core";
import type { CourtClient } from "../client/CourtClient";

export async function resolveActorRole(
  client: CourtClient,
  interaction: ChatInputCommandInteraction,
): Promise<AccessRole | null> {
  if (client.isDeveloper(interaction.user.id)) return "DEVELOPER";

  const access = await client.services.servers.resolveAccess(
    interaction.guildId!,
    { id: interaction.user.id, username: interaction.user.username },
    {
      isDeveloper: false,
      isGuildAdmin: interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild) ?? false,
    },
  );

  return access.role;
}
