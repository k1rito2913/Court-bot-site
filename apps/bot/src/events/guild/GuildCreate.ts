import { Events, type Guild } from "discord.js";
import { Event } from "../../base/Event";
import type { CourtClient } from "../../client/CourtClient";

// Бот добавлен на сервер.
export default class GuildCreate extends Event<Events.GuildCreate> {
  constructor(client: CourtClient) {
    super(client, { name: Events.GuildCreate, description: "Бот добавлен на сервер" });
  }

  async execute(guild: Guild): Promise<void> {
    const server = await this.client.services.servers.ensureRegistered(
      guild.id,
      guild.name,
      guild.ownerId,
    );
    this.client.logger.info(
      { guildId: guild.id, serverId: server.id, name: guild.name },
      "Окружение сервера создано",
    );
  }
}
