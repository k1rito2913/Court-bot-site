import { Client, Collection, GatewayIntentBits, Partials } from "discord.js";
import type { AppEnv, Logger } from "@court/shared";
import type { Command } from "../base/Command";
import type { SubCommand } from "../base/SubCommand";
import type { ComponentHandler } from "../base/types";
import type { BotServices } from "./services";
import { Handler } from "./Handler";

// Discord-клиент.
export class CourtClient extends Client {
  readonly commands = new Collection<string, Command>();
  readonly subCommands = new Collection<string, SubCommand>();
  readonly components = new Collection<string, ComponentHandler>();
  readonly cooldowns = new Collection<string, Collection<string, number>>();
  private readonly handler = new Handler(this);

  constructor(
    readonly services: BotServices,
    readonly env: AppEnv,
    readonly logger: Logger,
  ) {
    super({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
      ],
      partials: [Partials.GuildMember, Partials.Message, Partials.Channel],
    });
  }

  isDeveloper(discordUserId: string): boolean {
    return this.env.systemAdminDiscordIds.includes(discordUserId);
  }

  async init(): Promise<void> {
    await this.handler.loadAll();
    await this.login(this.env.DISCORD_BOT_TOKEN);
  }

  async shutdown(): Promise<void> {
    this.logger.info("Discord-клиент останавливается");
    await this.destroy();
  }
}
