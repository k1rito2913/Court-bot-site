import type { ChatInputCommandInteraction } from "discord.js";
import { SubCommand } from "../../base/SubCommand";
import { resolveCaseOption } from "../../lib/caseOption";
import { requireLeadership, requireServer } from "../../lib/guards";
import { mentionOf, requireCourtMember } from "../../lib/courtMember";
import { auditCommand } from "../../lib/audit";

export default class CaseUnassign extends SubCommand {
  readonly name = "дело.снять";

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();

    const server = await requireServer(this.client, interaction);
    if (!server) return;

    if (!(await requireLeadership(this.client, interaction))) return;

    const caseView = await resolveCaseOption(this.client, interaction, server.id);
    if (!caseView) return;

    const member = await requireCourtMember(this.client, interaction, server.id);
    if (!member) return;

    const { removed } = await this.client.services.caseAdmin.unassign({
      serverId: server.id,
      caseId: caseView.id,
      memberId: member.memberId,
      actorUserId: interaction.user.id,
    });

    await this.client.services.sync.caseChanged(caseView.id);
    if (removed > 0) {
      await auditCommand(this.client, interaction, server.id, {
        action: "CASE_UNASSIGNED",
        entity: "case",
        entityId: caseView.id,
        summary: `${member.displayName} снят с обращения «${caseView.title}»`,
        after: { memberId: member.memberId },
      });
    }

    await interaction.editReply(
      removed > 0
        ? `${mentionOf(member)} снят с обращения «${caseView.title}».`
        : `${mentionOf(member)} не был назначен на обращение «${caseView.title}».`,
    );
  }
}
