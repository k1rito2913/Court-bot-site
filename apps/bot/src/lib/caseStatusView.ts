import {
  ActionRowBuilder,
  ContainerBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  escapeMarkdown,
  hyperlink,
} from "discord.js";
import type { AssignedCaseView } from "../client/services";
import { unique, uniqueOptions } from "./selectOptions";

export const CASE_PICK_PREFIX = "case-status:pick";

const ROLE_LABELS: Record<string, string> = {
  JUDGE: "судья",
  SECRETARY: "секретарь",
  ASSISTANT: "помощник",
  OBSERVER: "наблюдатель",
};

export function buildCasePicker(cases: AssignedCaseView[]): {
  container: ContainerBuilder;
  components: ActionRowBuilder<StringSelectMenuBuilder>[];
} {
  const header = "## Ваши обращения";
  const container = new ContainerBuilder()
    .setAccentColor(0x5865f2)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(header));
  let list = "";
  for (const item of unique(cases, (entry) => entry.caseId)) {
    const entry = `• ${hyperlink(escapeMarkdown(truncate(item.title, 80)), item.url)}\n` +
      `-# статус: **${item.statusName ?? "не задан"}**${rolesOf(item.roles)}`;
    const next = list ? `${list}\n\n${entry}` : entry;
    if (header.length + next.length > 4000) break;
    list = next;
  }
  if (list) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(list));
  }

  const menu = new StringSelectMenuBuilder()
    .setCustomId(CASE_PICK_PREFIX)
    .setPlaceholder("Выберите обращение")
    .addOptions(
      uniqueOptions(
        cases,
        (item) => item.caseId,
        (item) => ({
          label: truncate(item.title, 100),
          description: truncate(`Статус: ${item.statusName ?? "не задан"}`, 100),
          value: item.caseId,
        }),
      ),
    );

  return {
    container,
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
  };
}

const rolesOf = (roles: string[]): string => {
  if (roles.length === 0) return "";
  const labels = [...new Set(roles.map((r) => ROLE_LABELS[r] ?? r.toLowerCase()))];
  return ` · ${labels.join(", ")}`;
};

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
