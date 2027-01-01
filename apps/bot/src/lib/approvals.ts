import type { Logger } from "@court/shared";
import {
  applyClaimAccrual,
  decideApproval,
  requestApprovalByDiscordId,
  userIdByDiscordId,
  type PrismaClient,
} from "@court/db";
import type { ApprovalMessenger, DiscordSync } from "@court/notifications";
import type { ApprovalDecisionService } from "../client/services";

export function createApprovalService(deps: {
  prisma: PrismaClient;
  messenger: ApprovalMessenger;
  sync: DiscordSync;
  logger: Logger;
}): ApprovalDecisionService {
  return {
    async decide({ approvalId, approved, deciderDiscordUserId, serverId }) {
      const exists = await deps.prisma.statusApproval.findUnique({ where: { id: approvalId }, select: { state: true, serverId: true } });
      if (!exists || exists.serverId !== serverId) return { ok: false, reason: "Заявка не найдена." };
      if (exists.state !== "PENDING") return { ok: false, reason: "Заявка уже закрыта." };

      const deciderUserId = await userIdByDiscordId(deps.prisma, deciderDiscordUserId);
      const result = await decideApproval(
        {
          prisma: deps.prisma,
          messenger: deps.messenger,
          sync: deps.sync,
          accrue: (transition) => applyClaimAccrual(deps.prisma, deps.logger, transition, "bot"),
        },
        { approvalId, approved, deciderUserId },
      );
      if (!result.ok) return { ok: false, reason: `${result.reason}.` };
      return { ok: true, statusName: result.statusName };
    },
  };
}

export async function requestApproval(
  prisma: PrismaClient,
  messenger: ApprovalMessenger,
  input: { serverId: string; caseId: string; statusId: string; requesterDiscordId: string },
): Promise<{ created: boolean }> {
  const { created } = await requestApprovalByDiscordId({ prisma, messenger }, input);
  return { created };
}
