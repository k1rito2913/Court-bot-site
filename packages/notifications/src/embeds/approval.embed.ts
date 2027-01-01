import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, SeparatorBuilder, SeparatorSpacingSize, userMention } from "discord.js";
import { cardLink } from "../message-components";
import { cardLayout } from "./layout";

export const APPROVE_PREFIX = "approval:approve";
export const REJECT_PREFIX = "approval:reject";

export interface ApprovalView {
  approvalId: string;
  caseTitle: string;
  caseUrl: string;
  statusName: string;
  requestedByDiscordId: string;
  decision: { approved: boolean; deciderDiscordId: string; decidedAt: Date } | null;
  cancelled?: boolean;
  inThread: boolean;
}

// Запрос на решение.
export function buildApprovalEmbed(
  view: ApprovalView,
  options: { includeButtons?: boolean } = {},
): ContainerBuilder {
  const pending = !view.decision && !view.cancelled;
  const action = pending ? "Требуется подтверждение решения" : "Решение по обращению";
  const body: string[] = [];
  if (view.decision) body.push(view.decision.approved ? "Решение подтверждено" : "Решение отклонено");
  else if (view.cancelled) body.push("Заявка отозвана");
  body.push(
    `**${pending ? "Запрошенный статус" : "Статус"}:** ${view.statusName}\n**Запросил:** ${userMention(view.requestedByDiscordId)}`,
  );
  if (view.decision) body.push(`**Принял решение:** ${userMention(view.decision.deciderDiscordId)}`);
  const caseTitle = view.inThread ? null : cardLink(truncate(view.caseTitle, 240), view.caseUrl);
  const header = caseTitle ? `## ${caseTitle}\n**${action}**` : `## ${action}`;
  const footer = view.decision ? `<t:${Math.floor(view.decision.decidedAt.getTime() / 1000)}:F>` : undefined;
  const card = cardLayout({ color: colorFor(view), header, body, footer });
  if (pending && options.includeButtons !== false) {
    card.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    );
    card.addActionRowComponents(...buildApprovalComponents(view));
  }
  return card;
}

export function buildApprovalComponents(
  view: Pick<ApprovalView, "approvalId" | "decision" | "cancelled">,
) {
  if (view.decision || view.cancelled) return [];

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${APPROVE_PREFIX}:${view.approvalId}`)
      .setLabel("Подтвердить")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`${REJECT_PREFIX}:${view.approvalId}`)
      .setLabel("Отклонить")
      .setStyle(ButtonStyle.Danger),
  );

  return [row.toJSON()];
}

// Сообщение в канал решений.
export function buildDecisionMessage(view: {
  caseUrl: string;
  statusName: string;
  roleIds: string[];
}): string {
  const tags = view.roleIds.map((id) => `<@&${id}>`).join(" ");
  return `${tags}\n${view.caseUrl} — ${decisionPhrase(view.statusName)}`.trimStart();
}

function decisionPhrase(statusName: string): string {
  const normalized = statusName.trim().toLowerCase();
  if (normalized === "рассмотрено") return "Рассмотрено, в архив.";
  if (normalized === "отказано" || normalized === "отклонено") return "Отказано, в архив.";
  return `${statusName}, в архив.`;
}

const colorFor = (view: Pick<ApprovalView, "decision" | "cancelled">): number => {
  if (!view.decision && view.cancelled) return 0x99aab5;
  if (!view.decision) return 0xfaa81a;
  return view.decision.approved ? 0x2ecc71 : 0xed4245;
};

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
