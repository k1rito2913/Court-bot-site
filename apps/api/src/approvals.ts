import { AppError } from "@court/shared";
import { decideApproval, requestApprovalDecision, type PrismaClient } from "@court/db";
import type { ApprovalMessenger, DiscordSync } from "@court/notifications";
import type { StatusStatKind } from "@court/core";

export interface RequestDecisionInput {
  serverId: string;
  caseId: string;
  statusId: string;
  requestedByUserId: string;
}

export interface DecideInput {
  approvalId: string;
  approved: boolean;
  deciderUserId: string;
}

// Заявки на окончательное решение.
export class ApprovalService {
  constructor(
    private readonly deps: {
      prisma: PrismaClient;
      messenger: ApprovalMessenger;
      sync: DiscordSync;
      applyClaimAccrual?: (input: {
        serverId: string;
        caseId: string;
        previous: StatusStatKind | null;
        next: StatusStatKind | null;
        actorUserId: string | null;
      }) => Promise<void>;
    },
  ) {}

  async request(input: RequestDecisionInput): Promise<{ id: string; created: boolean }> {
    return requestApprovalDecision(this.deps, input);
  }

  async decide(input: DecideInput): Promise<{ statusName: string }> {
    const result = await decideApproval(
      { prisma: this.deps.prisma, messenger: this.deps.messenger, sync: this.deps.sync, accrue: this.deps.applyClaimAccrual },
      { approvalId: input.approvalId, approved: input.approved, deciderUserId: input.deciderUserId },
    );
    if (!result.ok) {
      throw result.code === "NOT_FOUND"
        ? new AppError(result.reason, "NOT_FOUND", 404)
        : new AppError(result.reason, "APPROVAL_SETTLED", 409);
    }
    return { statusName: result.statusName };
  }
}
