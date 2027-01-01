import {
  ApplicationCommandOptionType,
  MessageFlags,
  PermissionsBitField,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { Command } from "../../base/Command";
import { Category } from "../../base/types";
import type { CourtClient } from "../../client/CourtClient";
import { unique } from "../../lib/selectOptions";

// /дело
export default class CourtCommand extends Command {
  constructor(client: CourtClient) {
    super(client, {
      name: "дело",
      description: "Управление обращениями: состав и каналы",
      category: Category.Cases,
      defaultMemberPermissions: PermissionsBitField.Flags.ManageGuild,
      requiredScope: "cases.manage",
      cooldown: 3,
      options: [
        {
          name: "назначить",
          description: "Назначить сотрудника на обращение",
          type: ApplicationCommandOptionType.Subcommand,
          options: [caseOption(), memberOption("Сотрудник из состава")],
        },
        {
          name: "снять",
          description: "Снять сотрудника с обращения",
          type: ApplicationCommandOptionType.Subcommand,
          options: [caseOption(), memberOption("Сотрудник")],
        },
      ],
    });
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.reply({
      content: "Укажите подкоманду: назначить, снять.",
      flags: MessageFlags.Ephemeral,
    });
  }

  override async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused(true);

    if (!interaction.guildId) {
      await interaction.respond([]);
      return;
    }

    const server = await this.client.services.servers.getByGuildId(interaction.guildId);
    if (!server) {
      await interaction.respond([]);
      return;
    }

    if (focused.name === "обращение") {
      const found = await this.client.services.caseAdmin.search(server.id, focused.value.trim(), 25);

      await interaction.respond(
        unique(found, (item) => item.caseId).map((item) => ({
          name: truncate(item.statusName ? `${item.title} — ${item.statusName}` : item.title, 100),
          value: item.caseId,
        })),
      );
      return;
    }

    if (focused.name === "сотрудник") {
      const query = focused.value.trim().toLowerCase();
      const members = await this.client.services.caseAdmin.listCourtMembers(server.id);

      await interaction.respond(
        unique(members, (m) => m.memberId)
          .filter((m) => !query || m.displayName.toLowerCase().includes(query))
          .slice(0, 25)
          .map((m) => ({
            name: truncate(
              m.positions.length > 0 ? `${m.displayName} — ${m.positions[0]}` : m.displayName,
              100,
            ),
            value: m.memberId,
          })),
      );
      return;
    }

    await interaction.respond([]);
  }
}

const caseOption = () => ({
  name: "обращение",
  description: "Тема обращения",
  type: ApplicationCommandOptionType.String,
  required: true,
  autocomplete: true,
});

const memberOption = (description: string) => ({
  name: "сотрудник",
  description,
  type: ApplicationCommandOptionType.String,
  required: true,
  autocomplete: true,
});

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
