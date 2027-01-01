import { Events, type Guild } from "discord.js";
import { Event } from "../../base/Event";
import type { CourtClient } from "../../client/CourtClient";

// Бот удалён с сервера.
export default class GuildDelete extends Event<Events.GuildDelete> {
  constructor(client: CourtClient) {
    super(client, { name: Events.GuildDelete, description: "Бот удалён с сервера" });
  }

  async execute(guild: Guild): Promise<void> {
    await this.client.services.servers.markLeft(guild.id);
    this.client.logger.warn({ guildId: guild.id }, "Сервер деактивирован");
  }
}
