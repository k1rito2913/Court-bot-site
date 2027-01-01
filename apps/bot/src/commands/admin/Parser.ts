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
import { autocompleteSections } from "../../lib/parserSection";

const sectionOption = {
  name: "раздел",
  description: "Какой раздел форума",
  type: ApplicationCommandOptionType.String,
  required: false,
  autocomplete: true,
};

// /парсер
export default class Parser extends Command {
  constructor(client: CourtClient) {
    super(client, {
      name: "парсер",
      description: "Разделы форума: добавление, проверка, запуск",
      category: Category.Admin,
      defaultMemberPermissions: PermissionsBitField.Flags.ManageGuild,
      requiredScope: "parser.manage",
      cooldown: 5,
      options: [
        {
          name: "добавить",
          description: "Добавить раздел форума",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "название",
              description: "Например: Федеральный суд",
              type: ApplicationCommandOptionType.String,
              required: true,
              max_length: 100,
            },
            {
              name: "url",
              description: "Ссылка на раздел форума",
              type: ApplicationCommandOptionType.String,
              required: true,
            },
          ],
        },
        {
          name: "включить",
          description: "Включить проверку раздела по расписанию",
          type: ApplicationCommandOptionType.Subcommand,
          options: [sectionOption],
        },
        {
          name: "выключить",
          description: "Остановить проверку раздела",
          type: ApplicationCommandOptionType.Subcommand,
          options: [sectionOption],
        },
        {
          name: "тест",
          description: "Проверить подключение к разделу",
          type: ApplicationCommandOptionType.Subcommand,
          options: [sectionOption],
        },
        {
          name: "запустить",
          description: "Разовая проверка прямо сейчас",
          type: ApplicationCommandOptionType.Subcommand,
          options: [sectionOption],
        },
        {
          name: "ссылка",
          description: "Изменить URL раздела",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "url",
              description: "Новая ссылка на раздел",
              type: ApplicationCommandOptionType.String,
              required: true,
            },
            sectionOption,
          ],
        },
        {
          name: "интервал",
          description: "Периодичность проверки в минутах",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "минуты",
              description: "По умолчанию 5",
              type: ApplicationCommandOptionType.Integer,
              required: true,
              min_value: 1,
              max_value: 1440,
            },
            sectionOption,
          ],
        },
        {
          name: "уведомления",
          description: "Роль для упоминания при новом обращении из этого раздела",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "роль",
              description: "Кого упоминать",
              type: ApplicationCommandOptionType.Role,
              required: false,
            },
            {
              name: "название",
              description: "Как называть в тексте: «в Верховный суд»",
              type: ApplicationCommandOptionType.String,
              required: false,
              max_length: 60,
            },
            sectionOption,
          ],
        },
        {
          name: "удалить",
          description: "Убрать раздел из отслеживания",
          type: ApplicationCommandOptionType.Subcommand,
          options: [sectionOption],
        },
      ],
    });
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.reply({
      content:
        "Подкоманды: список, добавить, включить, выключить, тест, запустить, ссылка, интервал, удалить.",
      flags: MessageFlags.Ephemeral,
    });
  }

  override async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    await autocompleteSections(this.client, interaction);
  }
}
