import type { ChatInputCommandInteraction } from "discord.js";
import { Command } from "../../base/Command";
import { Category } from "../../base/types";
import type { CourtClient } from "../../client/CourtClient";
import { buildParoleModal } from "../../lib/economyModals";

// /удо
export default class Parole extends Command {
  constructor(client: CourtClient) {
    super(client, {
      name: "удо",
      description: "Оформить условно-досрочное освобождение",
      category: Category.Cases,
      allowCourtMembers: true,
      cooldown: 5,
      options: [],
    });
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.showModal(buildParoleModal());
  }
}
