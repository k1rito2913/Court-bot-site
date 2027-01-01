export type ApprovalState = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

export interface ApprovalRequest {
  id: string;
  serverId: string;
  caseId: string;
  statusId: string;
  state: ApprovalState;
  requestedById: string;
  channelId: string | null;
  messageId: string | null;
}

export interface ApprovalDecision {
  approved: boolean;
  deciderUserId: string;
}

// Право решать по заявке.
export function canDecide(userRoleIds: string[], supervisorRoleIds: string[]): boolean {
  if (supervisorRoleIds.length === 0) return false;
  return userRoleIds.some((roleId) => supervisorRoleIds.includes(roleId));
}

export const isOpen = (request: { state: ApprovalState }): boolean => request.state === "PENDING";
