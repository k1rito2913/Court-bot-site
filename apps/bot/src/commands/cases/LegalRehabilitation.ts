import type { ChatInputCommandInteraction } from "discord.js";
import { Command } from "../../base/Command";
import { Category } from "../../base/types";
import type { CourtClient } from "../../client/CourtClient";
import { buildRehabilitationModal } from "../../lib/economyModals";

// /юр
export default class LegalRehabilitation extends Command {
  constructor(client: CourtClient) {
    super(client, {
      name: "юр",
      description: "Оформить юридическую реабилитацию",
      category: Category.Cases,
      allowCourtMembers: true,
      cooldown: 5,
      options: [],
    });
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    // showModal нельзя после deferReply.
    await interaction.showModal(buildRehabilitationModal());
  }
}
