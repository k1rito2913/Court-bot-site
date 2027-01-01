import {
  MessageFlags,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from "discord.js";
import { Command } from "../../base/Command";
import { Category } from "../../base/types";
import type { CourtClient } from "../../client/CourtClient";
import { buildCaseModalFor } from "../../lib/caseModalData";
import { buildCasePicker } from "../../lib/caseStatusView";
import { requireServer } from "../../lib/guards";

// /обращение
export default class CaseCommand extends Command {
  constructor(client: CourtClient) {
    super(client, {
      name: "обращение",
      description: "Управление назначенным на вас обращением",
      category: Category.Cases,
      defaultMemberPermissions: PermissionsBitField.Flags.UseApplicationCommands,
      allowCourtMembers: true,
      cooldown: 3,
      options: [],
    });
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const assigned = await this.client.services.caseAdmin.listAssignedTo(
      server.id,
      interaction.user.id,
    );

    if (assigned.length === 0) {
      await interaction.reply({
        content: "На вас не назначено ни одного обращения.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (assigned.length > 1) {
      const picker = buildCasePicker(assigned);
      await interaction.reply({
        components: [picker.container, ...picker.components],
        flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] },
      });
      return;
    }

    await interaction.showModal(await buildCaseModalFor(this.client, server.id, assigned[0]!));
  }
}
