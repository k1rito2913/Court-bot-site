import type { ContainerBuilder } from "discord.js";
import { cardLayout } from "./layout";
import { cardLink } from "../message-components";
import { mentionOrName } from "./mention";
import { ASSIGNMENT_ROLE_LABELS, type CaseCardView } from "@court/core";

const DEFAULT_COLOR = 0x5865f2;

// Карточка обращения.
export function buildCaseEmbed(view: CaseCardView): ContainerBuilder {
  return cardLayout({
    color: colorOf(view.statusColor),
    header: `## ${cardLink(truncate(view.title, 240), view.url)}`,
    body: `**Статус:** ${view.statusName ?? "не задан"}\n**Состав:**\n${compositionOf(view)}`,
  });
}

function compositionOf(view: CaseCardView): string {
  if (view.assignees.length === 0) return "не назначен";

  const order = Object.keys(ASSIGNMENT_ROLE_LABELS);
  const lines = [...view.assignees]
    .sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))
    .map((a) => `${mentionOrName(a.discordUserId, a.displayName)} — ${ASSIGNMENT_ROLE_LABELS[a.role]}`);

  return truncate(lines.join("\n"), 1024);
}

function colorOf(hex: string | null): number {
  const parsed = Number.parseInt(hex ?? "", 16);
  return Number.isNaN(parsed) ? DEFAULT_COLOR : parsed;
}

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
