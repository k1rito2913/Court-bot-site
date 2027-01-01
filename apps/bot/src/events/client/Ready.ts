import { Events } from "discord.js";
import { registerSlashCommands } from "../../lib/commands";
import { Event } from "../../base/Event";
import type { CourtClient } from "../../client/CourtClient";

export default class Ready extends Event<Events.ClientReady> {
  constructor(client: CourtClient) {
    super(client, { name: Events.ClientReady, description: "Готовность клиента", once: true });
  }

  async execute(): Promise<void> {
    const { user, guilds, logger } = this.client;
    logger.info({ tag: user?.tag, guilds: guilds.cache.size }, "Бот запущен");

    await this.syncGuilds();
    await registerSlashCommands(this.client);
  }

  // Регистрация окружений.
  private async syncGuilds(): Promise<void> {
    const { guilds, services, logger } = this.client;

    for (const guild of guilds.cache.values()) {
      try {
        const server = await services.servers.ensureRegistered(
          guild.id,
          guild.name,
          guild.ownerId,
        );
        logger.info({ guildId: guild.id, serverId: server.id, name: guild.name }, "Окружение сервера готово");
      } catch (err) {
        logger.error(
          { guildId: guild.id, err: err instanceof Error ? err.message : String(err) },
          "Не удалось зарегистрировать сервер",
        );
      }
    }
  }
}
