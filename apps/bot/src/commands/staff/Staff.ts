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
import { buildStaffEmbeds } from "@court/notifications";

// /состав
export default class Staff extends Command {
  constructor(client: CourtClient) {
    super(client, {
      name: "состав",
      description: "Состав суда: просмотр и управление",
      category: Category.Staff,
      defaultMemberPermissions: PermissionsBitField.Flags.ManageGuild,
      cooldown: 5,
      options: [
        {
          name: "группа",
          description: "Управление должностями",
          type: ApplicationCommandOptionType.SubcommandGroup,
          options: [
            {
              name: "создать",
              description: "Создать должность",
              type: ApplicationCommandOptionType.Subcommand,
              options: [
                { name: "название", description: "Название должности", type: ApplicationCommandOptionType.String, required: true },
                { name: "порядок", description: "Порядок отображения", type: ApplicationCommandOptionType.Integer, required: false },
              ],
            },
            {
              name: "удалить",
              description: "Удалить должность",
              type: ApplicationCommandOptionType.Subcommand,
              options: [
                { name: "должность", description: "Должность", type: ApplicationCommandOptionType.String, required: true, autocomplete: true },
              ],
            },
          ],
        },
        {
          name: "канал",
          description: "Канал для постоянного сообщения с составом",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "канал",
              description: "Текстовый канал",
              type: ApplicationCommandOptionType.Channel,
              required: true,
            },
          ],
        },
        {
          name: "добавить",
          description: "Добавить сотрудника в должность",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            { name: "должность", description: "Должность", type: ApplicationCommandOptionType.String, required: true, autocomplete: true },
            { name: "пользователь", description: "Пользователь Discord", type: ApplicationCommandOptionType.User, required: true },
            {
              name: "ник_на_форуме",
              description: "Нужен, чтобы связать ответы судьи на форуме с составом",
              type: ApplicationCommandOptionType.String,
              required: false,
              max_length: 64,
            },
          ],
        },
      ],
    });
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();

    const server = await this.client.services.servers.getByGuildId(interaction.guildId!);
    if (!server) {
      await interaction.editReply({ content: "Сервер не зарегистрирован в системе." });
      return;
    }

    const positions = await this.client.services.staff.listPositions(server.id);
    await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: buildStaffEmbeds({ positions }),
      allowedMentions: { parse: [] },
    });
  }

  override async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    if (!interaction.guildId) return;

    const server = await this.client.services.servers.getByGuildId(interaction.guildId);
    if (!server) {
      await interaction.respond([]);
      return;
    }

    const query = interaction.options.getFocused().toLowerCase();
    const positions = await this.client.services.staff.listPositions(server.id);

    await interaction.respond(
      positions
        .filter((p) => p.name.toLowerCase().includes(query))
        .slice(0, 25)
        .map((p) => ({ name: `${p.name} (${p.members.length})`, value: p.id })),
    );
  }
}

export { MessageFlags };
