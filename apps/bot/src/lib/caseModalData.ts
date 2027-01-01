import type { CourtClient } from "../client/CourtClient";
import type { AssignedCaseView } from "../client/services";
import { buildCaseModal } from "./caseModal";
import { splitHearing } from "./hearing";

// Окно управления делом.
export async function buildCaseModalFor(
  client: CourtClient,
  serverId: string,
  caseView: AssignedCaseView,
): Promise<ReturnType<typeof buildCaseModal>> {
  const [statuses, state, courtMembers, roster] = await Promise.all([
    client.services.statuses.list(serverId),
    client.services.caseAdmin.getManageState(caseView.caseId),
    client.services.caseAdmin.listCourtMembers(serverId),
    client.services.caseAdmin.getRoster(serverId, caseView.caseId),
  ]);

  return buildCaseModal({
    caseView,
    statuses,
    courtMembers,
    presidingMemberId: roster?.presidingMemberId ?? null,
    panelMemberIds: roster?.panelMemberIds ?? [],
    secretaryMemberId: roster?.secretaryMemberId ?? null,
    hearing: splitHearing(state?.hearingAt ?? null),
    hearingPlace: state?.hearingPlace ?? null,
  });
}
