import type { ChatInputCommandInteraction } from "discord.js";
import type { CourtClient } from "../client/CourtClient";

export abstract class SubCommand {
  abstract readonly name: string;

  constructor(protected readonly client: CourtClient) {}

  abstract execute(interaction: ChatInputCommandInteraction): Promise<void>;
}
