import {
  MessageFlags,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { ServerSettingsView } from "../client/services";
import type { CourtClient } from "../client/CourtClient";

export async function requireServer(
  client: CourtClient,
  interaction: ChatInputCommandInteraction,
): Promise<ServerSettingsView | null> {
  if (!interaction.guildId) {
    await reply(interaction, "Команда работает только на сервере.");
    return null;
  }

  const existing = await client.services.servers.getByGuildId(interaction.guildId);
  if (existing) return existing;

  try {
    const created = await client.services.servers.ensureRegistered(
      interaction.guildId,
      interaction.guild?.name ?? interaction.guildId,
    );
    client.logger.warn({ guildId: interaction.guildId }, "Окружение сервера создано по требованию");
    return created;
  } catch (err) {
    client.logger.error(
      { guildId: interaction.guildId, err: err instanceof Error ? err.message : String(err) },
      "Не удалось создать окружение сервера",
    );
    await reply(
      interaction,
      "Не удалось получить доступ к базе данных. Проверьте, что применены миграции и запущен PostgreSQL.",
    );
    return null;
  }
}

async function reply(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  if (interaction.deferred || interaction.replied) await interaction.editReply({ content });
  else await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

export async function requireLeadership(
  client: CourtClient,
  interaction: ChatInputCommandInteraction,
): Promise<boolean> {
  const context = {
    isDeveloper: client.isDeveloper(interaction.user.id),
    isGuildAdmin:
      interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild) ?? false,
  };
  const role = await client.services.servers.resolveRole(interaction.guildId!, interaction.user.id, context);

  if (role === "DEVELOPER" || role === "LEADER") return true;
  if (role === "DEPUTY_LEADER") {
    if (await client.services.servers.hasScope(interaction.guildId!, interaction.user.id, "cases.manage", context)) return true;
    await interaction.editReply("Лидер не выдал вам права «Рабочее пространство»: вести обращения нельзя.");
    return false;
  }

  await interaction.editReply(
    "Эта подкоманда доступна только лидеру, заместителю лидера.",
  );
  return false;
}
