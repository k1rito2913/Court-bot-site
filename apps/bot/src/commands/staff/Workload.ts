import {
  ApplicationCommandOptionType,
  ChannelType,
  MessageFlags,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from "discord.js";
import { Command } from "../../base/Command";
import { Category } from "../../base/types";
import type { CourtClient } from "../../client/CourtClient";

// /занятость
export default class Workload extends Command {
  constructor(client: CourtClient) {
    super(client, {
      name: "занятость",
      description: "Кто чем занят сейчас",
      category: Category.Staff,
      defaultMemberPermissions: PermissionsBitField.Flags.ManageGuild,
      cooldown: 5,
      options: [
        {
          name: "канал",
          description: "Канал для постоянно обновляемой доски занятости",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "канал",
              description: "Текстовый канал",
              type: ApplicationCommandOptionType.Channel,
              required: true,
              channel_types: [ChannelType.GuildText, ChannelType.GuildAnnouncement],
            },
          ],
        },
        {
          name: "обновить",
          description: "Перерисовать доску вручную",
          type: ApplicationCommandOptionType.Subcommand,
        },
      ],
    });
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.reply({
      content: "Подкоманды: показать, канал, обновить.",
      flags: MessageFlags.Ephemeral,
    });
  }
}
