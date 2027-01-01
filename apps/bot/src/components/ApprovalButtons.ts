import { MessageFlags } from "discord.js";
import { APPROVE_PREFIX, REJECT_PREFIX } from "@court/notifications";
import { canDecide, supervisorRoleIds } from "@court/core";
import type { CourtClient } from "../client/CourtClient";
import type { ComponentHandler, ComponentInteraction } from "../base/types";

// Кнопки подтверждения решения.
class ApprovalButton implements ComponentHandler {
  constructor(
    readonly prefix: string,
    private readonly approved: boolean,
  ) {}

  async execute(
    interaction: ComponentInteraction,
    args: string[],
    client: CourtClient,
  ): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const approvalId = args[0];
    if (!approvalId) {
      await interaction.editReply("Кнопка устарела.");
      return;
    }

    if (!interaction.guildId) {
      await interaction.editReply("Кнопка работает только на сервере.");
      return;
    }

    const server = await client.services.servers.getByGuildId(interaction.guildId);
    if (!server) {
      await interaction.editReply("Сервер не зарегистрирован в системе.");
      return;
    }

    const supervisors = await supervisorRoleIds(client.services.roles, server.id);
    const memberRoles = roleIdsOf(interaction);

    if (!canDecide(memberRoles, supervisors)) {
      await interaction.editReply(
        supervisors.length === 0
          ? "Роли ПВС и ЗПВС ещё не заданы. Укажите их в настройках панели."
          : "Подтверждать решения могут только ПВС и ЗПВС.",
      );
      return;
    }

    const result = await client.services.approvals.decide({
      approvalId,
      approved: this.approved,
      deciderDiscordUserId: interaction.user.id,
      serverId: server.id,
    });

    if (!result.ok) {
      await interaction.editReply(result.reason);
      return;
    }

    await interaction.editReply(
      this.approved
        ? `Решение подтверждено: **${result.statusName}**.`
        : "Решение отклонено, статус обращения не изменён.",
    );
  }
}

function roleIdsOf(interaction: ComponentInteraction): string[] {
  const roles = interaction.member?.roles;
  if (!roles) return [];
  return Array.isArray(roles) ? roles : [...roles.cache.keys()];
}

export const approveButton = new ApprovalButton(APPROVE_PREFIX, true);
export const rejectButton = new ApprovalButton(REJECT_PREFIX, false);

export default [approveButton, rejectButton];
