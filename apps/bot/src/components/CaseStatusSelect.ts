import type { CourtClient } from "../client/CourtClient";
import type { ComponentHandler, ComponentInteraction } from "../base/types";
import { MessageFlags } from "discord.js";
import { buildCaseModalFor } from "../lib/caseModalData";
import { CASE_PICK_PREFIX } from "../lib/caseStatusView";

// Выбор обращения.
class CasePick implements ComponentHandler {
  readonly prefix = CASE_PICK_PREFIX;

  async execute(
    interaction: ComponentInteraction,
    _args: string[],
    client: CourtClient,
  ): Promise<void> {
    if (!interaction.isStringSelectMenu()) return;

    // deferUpdate нельзя, дальше модалка.
    if (!interaction.guildId) return;

    const server = await client.services.servers.getByGuildId(interaction.guildId);
    if (!server) return;

    const caseId = interaction.values[0];
    if (!caseId) return;

    const assigned = await client.services.caseAdmin.listAssignedTo(server.id, interaction.user.id);
    const picked = assigned.find((item) => item.caseId === caseId);

    if (!picked) {
      await interaction.reply({
        content: "Это обращение больше не назначено на вас.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.showModal(await buildCaseModalFor(client, server.id, picked));
  }
}

export default [new CasePick()];
