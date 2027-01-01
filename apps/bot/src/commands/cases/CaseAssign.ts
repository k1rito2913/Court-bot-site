import type { ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveCaseOption } from "../../lib/caseOption";
import { requireLeadership, requireServer } from "../../lib/guards";
import { mentionOf, requireCourtMember } from "../../lib/courtMember";
import { auditCommand } from "../../lib/audit";

export default class CaseAssign extends SubCommand {
  readonly name = "дело.назначить";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    if (!(await requireLeadership(this.client, interaction))) return;

    const caseView = await resolveCaseOption(this.client, interaction, server.id);
    if (!caseView) return;

    const member = await requireCourtMember(this.client, interaction, server.id);
    if (!member) return;

    const result = await this.client.services.caseAdmin.assign({
      serverId: server.id,
      caseId: caseView.id,
      memberId: member.memberId,
      role: "JUDGE",
      actorUserId: interaction.user.id,
      replace: true,
    });

    if (!result.assigned) {
      await interaction.editReply(result.reason ?? "Назначение не выполнено.");
      return;
    }

    await this.client.services.sync.caseChanged(caseView.id);
    await auditCommand(this.client, interaction, server.id, {
      action: "CASE_ASSIGNED",
      entity: "case",
      entityId: caseView.id,
      summary: `${member.displayName} назначен председательствующим судьёй на обращение «${caseView.title}»`,
      after: { memberId: member.memberId, role: "JUDGE" },
    });

    await interaction.editReply(
      `${mentionOf(member)} назначен на обращение «${caseView.title}» как председательствующий судья.`,
    );
  }
}
