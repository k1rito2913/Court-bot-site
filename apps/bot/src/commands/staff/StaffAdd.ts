import { MessageFlags, userMention, type ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { requireServer } from "../../lib/guards";
import { findPosition, positionNotFound } from "../../lib/staffLookup";
import { auditCommand } from "../../lib/audit";

export default class StaffAdd extends SubCommand {
  readonly name = "состав.добавить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    const requested = interaction.options.getString("должность", true);
    const user = interaction.options.getUser("пользователь", true);
    const forumUsername = interaction.options.getString("ник_на_форуме")?.trim() || null;

    if (user.bot) {
      await interaction.editReply("Ботов в состав добавлять нельзя.");
      return;
    }

    const positions = await this.client.services.staff.listPositions(server.id);
    const target = findPosition(positions, requested);

    if (!target) {
      await interaction.editReply(positionNotFound(positions, requested));
      return;
    }

    if (target.members.some((m) => m.discordUserId === user.id)) {
      await interaction.editReply(
        `${userMention(user.id)} уже состоит в должности **${target.name}**.`,
      );
      return;
    }

    await this.client.services.staff.addMember({
      positionId: target.id,
      discordUserId: user.id,
      addedBy: interaction.user.id,
      forumUsername,
      username: user.username,
      displayName: user.globalName ?? user.displayName,
    });

    await this.client.services.sync.staffChanged(server.id);
    await auditCommand(this.client, interaction, server.id, {
      action: "MEMBER_ADDED",
      entity: "member",
      entityId: user.id,
      summary: `Сотрудник ${user.globalName ?? user.username} добавлен в должность «${target.name}»`,
      after: { discordUserId: user.id, position: target.name, forumUsername },
    });

    await interaction.editReply(
      `${userMention(user.id)} добавлен в должность **${target.name}**.` +
        (forumUsername
          ? `\nНик на форуме: \`${forumUsername}\`.`
          : "\n\nНик на форуме не указан. Без него система не свяжет ответы этого судьи " +
            "на форуме с составом и не закроет срок ответа. Добавьте параметр `ник_на_форуме` " +
            "или задайте его в веб-панели."),
    );
  }
}
