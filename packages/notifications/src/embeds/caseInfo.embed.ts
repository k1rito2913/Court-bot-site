import { type ContainerBuilder, escapeMarkdown, inlineCode, userMention } from "discord.js";
import { cardLayout } from "./layout";
import { formatHearingMoment } from "@court/core";
import { isDiscordId } from "@court/shared";

// Карточка дела.
export interface CaseInfoView {
  presidingJudgeDiscordId: string | null;
  presidingJudgeName: string | null;
  hearingPlace?: string | null;
  assignedAt: Date | null;
  statusName: string | null;
  isCollegial: boolean;
  panelJudges: { discordUserId: string; displayName: string }[];
  secretaries: { discordUserId: string; displayName: string }[];
  hearingAt: Date | null;
}

const COLOR = 0x5865f2;
const EMPTY = "-";

const FOOTER_TEXT = "Для управления статусом и другими элементами используйте команду /обращение";

export function buildCaseInfoEmbed(view: CaseInfoView, _commandId?: string | null): ContainerBuilder {
  const judge = person(view.presidingJudgeDiscordId, view.presidingJudgeName) ?? "отсутствует";
  const date = view.assignedAt ? `${formatHearingMoment(new Date(view.assignedAt))} МСК` : EMPTY;
  const status = view.statusName || EMPTY;
  const sections = [
    `### Председательствующий судья: ${judge}\n-# Дата назначения: ${date}`,
    `**Статус:** ${status.includes("`") ? escapeMarkdown(status) : inlineCode(status)}`,
  ];
  if (view.isCollegial) sections.push("**Коллегиальное рассмотрение:** Да");
  if (view.panelJudges.length > 0) {
    sections.push(`**Судьи коллегии:**\n${view.panelJudges.map((j) => person(j.discordUserId, j.displayName) ?? EMPTY).join("\n")}`);
  }
  if (view.secretaries.length > 0) {
    sections.push(`**${view.secretaries.length > 1 ? "Секретари суда" : "Секретарь суда"}:**\n${view.secretaries.map((s) => person(s.discordUserId, s.displayName) ?? EMPTY).join("\n")}`);
  }
  return cardLayout({ color: COLOR, body: sections, footer: FOOTER_TEXT, dividerBeforeFooter: true });
}

function person(discordUserId: string | null, name: string | null): string | null {
  if (discordUserId && isDiscordId(discordUserId)) return userMention(discordUserId);
  return name?.trim() ? escapeMarkdown(name.trim()) : null;
}
