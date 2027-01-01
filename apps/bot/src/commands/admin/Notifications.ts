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
import { NOTIFICATION_EVENT_TYPES } from "../../lib/eventTypes";

// /уведомления
export default class Notifications extends Command {
  constructor(client: CourtClient) {
    super(client, {
      name: "уведомления",
      description: "Каналы для уведомлений системы",
      category: Category.Admin,
      defaultMemberPermissions: PermissionsBitField.Flags.ManageGuild,
      requiredScope: "settings.manage",
      cooldown: 5,
      options: [
        {
          name: "канал",
          description: "Назначить канал для типа события",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "событие",
              description: "Тип события",
              type: ApplicationCommandOptionType.String,
              required: true,
              choices: NOTIFICATION_EVENT_TYPES.map((t) => ({ name: t.label, value: t.value })),
            },
            {
              name: "канал",
              description: "Куда отправлять",
              type: ApplicationCommandOptionType.Channel,
              required: true,
              channel_types: [ChannelType.GuildText, ChannelType.GuildAnnouncement],
            },
          ],
        },
        {
          name: "все",
          description: "Назначить один канал сразу для всех событий",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "канал",
              description: "Куда отправлять",
              type: ApplicationCommandOptionType.Channel,
              required: true,
              channel_types: [ChannelType.GuildText, ChannelType.GuildAnnouncement],
            },
          ],
        },
        {
          name: "выключить",
          description: "Отключить уведомления по типу события",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "событие",
              description: "Тип события",
              type: ApplicationCommandOptionType.String,
              required: true,
              choices: NOTIFICATION_EVENT_TYPES.map((t) => ({ name: t.label, value: t.value })),
            },
          ],
        },
      ],
    });
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.reply({
      content: "Укажите подкоманду: список, канал, все, выключить.",
      flags: MessageFlags.Ephemeral,
    });
  }
}
