import { REST, Routes } from "discord.js";
import type { CourtClient } from "../client/CourtClient";

// Регистрация slash-команд.
export async function registerSlashCommands(client: CourtClient): Promise<void> {
  const { commands, logger } = client;

  const { env } = client;
  const rest = new REST().setToken(env.DISCORD_BOT_TOKEN);
  const body = commands
    .filter((c) => !c.dev)
    .map((c) => ({
      name: c.name,
      description: c.description,
      options: c.options,
      default_member_permissions: c.defaultMemberPermissions.toString(),
      dm_permission: c.dmPermission,
    }));

  const report = (registered: unknown): void => {
    if (!Array.isArray(registered)) return;
    const ids = Object.fromEntries(
      registered
        .filter((c): c is { name: string; id: string } => typeof c?.id === "string")
        .map((c) => [c.name, c.id]),
    );
    logger.info({ ids }, "ID команд — впишите /обращение в DISCORD_CASE_COMMAND_ID");
  };

  if (env.DISCORD_DEV_GUILD_ID) {
    report(
      await rest.put(
        Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, env.DISCORD_DEV_GUILD_ID),
        { body },
      ),
    );
    logger.info(
      { count: body.length, guildId: env.DISCORD_DEV_GUILD_ID },
      "Команды зарегистрированы (dev)",
    );
    return;
  }

  report(await rest.put(Routes.applicationCommands(env.DISCORD_CLIENT_ID), { body }));
  logger.info({ count: body.length }, "Глобальные команды зарегистрированы");
}
