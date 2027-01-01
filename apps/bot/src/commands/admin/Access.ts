import {
  ApplicationCommandOptionType,
  MessageFlags,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from "discord.js";
import { ACCESS_ROLES, ROLE_LABELS } from "@court/core";
import { Command } from "../../base/Command";
import { Category } from "../../base/types";
import type { CourtClient } from "../../client/CourtClient";

// /доступ
export default class Access extends Command {
  constructor(client: CourtClient) {
    super(client, {
      name: "доступ",
      description: "Роли и права в панели",
      category: Category.Admin,
      defaultMemberPermissions: PermissionsBitField.Flags.ManageGuild,
      requiredScope: "access.manage",
      cooldown: 5,
      options: [
        {
          name: "выдать",
          description: "Выдать роль пользователю",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "пользователь",
              description: "Кому",
              type: ApplicationCommandOptionType.User,
              required: true,
            },
            {
              name: "роль",
              description: "Какую роль",
              type: ApplicationCommandOptionType.String,
              required: true,
              choices: ACCESS_ROLES.filter((role) => role !== "DEVELOPER").map((role) => ({
                name: ROLE_LABELS[role],
                value: role,
              })),
            },
          ],
        },
        {
          name: "забрать",
          description: "Убрать доступ",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "пользователь",
              description: "У кого",
              type: ApplicationCommandOptionType.User,
              required: true,
            },
          ],
        },
      ],
    });
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.reply({
      content: "Укажите подкоманду: список, выдать, забрать.",
      flags: MessageFlags.Ephemeral,
    });
  }
}
