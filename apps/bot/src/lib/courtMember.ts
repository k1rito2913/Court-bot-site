import { userMention, type ChatInputCommandInteraction } from "discord.js";
import type { CourtClient } from "../client/CourtClient";
import type { CourtMemberOption } from "../client/services";
import { isDiscordId } from "@court/shared";

// Сотрудник из параметра.
export async function requireCourtMember(
  client: CourtClient,
  interaction: ChatInputCommandInteraction,
  serverId: string,
): Promise<CourtMemberOption | null> {
  const raw = interaction.options.getString("сотрудник", true).trim();
  const members = await client.services.caseAdmin.listCourtMembers(serverId);

  if (members.length === 0) {
    await interaction.editReply(
      "В составе суда никого нет. Добавьте сотрудников: `/состав добавить`.",
    );
    return null;
  }

  const needle = raw.toLowerCase();
  const found =
    members.find((m) => m.memberId === raw) ??
    members.find((m) => m.discordUserId === raw) ??
    members.find((m) => m.displayName.toLowerCase() === needle) ??
    members.find((m) => m.displayName.toLowerCase().includes(needle)) ??
    null;

  if (!found) {
    client.logger.warn(
      { serverId, requested: raw, actor: interaction.user.id },
      "Запрошен сотрудник вне состава суда",
    );

    await interaction.editReply(
      `«${raw}» нет в составе суда. Выбирайте вариант из подсказки — там только состав из базы.`,
    );
    return null;
  }

  return found;
}

export const mentionOf = (member: CourtMemberOption): string =>
  isDiscordId(member.discordUserId)
    ? userMention(member.discordUserId)
    : member.displayName;
