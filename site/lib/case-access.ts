import type { Viewer } from "@/lib/access";
import { botPrisma } from "@/lib/bot/runtime";
import { prisma } from "@/lib/prisma";

// Права на обращение.
export type CaseAccess = {
  assigned: boolean;
  presiding: boolean;
  member: boolean;
  collegium: boolean;
  canManage: boolean;
  canChangePresiding: boolean;
  canWork: boolean;
};

export async function caseAccess(viewer: Viewer, caseId: string): Promise<CaseAccess> {
  if (!/^[0-9a-f-]{36}$/i.test(caseId)) {
    return { assigned: false, presiding: false, member: false, collegium: false, canManage: viewer.canManageCases, canChangePresiding: viewer.canManageCases, canWork: viewer.canManageCases };
  }
  const [assignment, board, party] = await Promise.all([
    botPrisma().caseAssignment.findFirst({
      where: { caseId, activeFlag: true, member: { isActive: true, userId: viewer.userId } },
      select: { id: true },
    }),
    prisma.caseBoard.findUnique({ where: { caseId }, select: { presidingUserId: true } }),
    prisma.caseParty.findMany({ where: { caseId, userId: viewer.userId, role: { in: ["COLLEGIUM", "SECRETARY"] } }, select: { role: true } }),
  ]);
  const assigned = assignment !== null;
  const presiding = Boolean(board?.presidingUserId && board.presidingUserId === viewer.userId);
  const member = party.length > 0;
  const collegium = party.some((p: { role: string }) => p.role === "COLLEGIUM");
  return {
    assigned,
    presiding,
    member,
    collegium,
    canManage: viewer.canManageCases || assigned || presiding || collegium,
    canChangePresiding: viewer.canManageCases || assigned || presiding,
    canWork: viewer.canManageCases || assigned || presiding || member,
  };
}
