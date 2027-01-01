import { type ContainerBuilder, hyperlink } from "discord.js";
import { buildBoard } from "./board";
import { mentionOrName } from "./mention";
import type { WorkloadEntry } from "@court/core";

export const WORKLOAD_BOARD_TITLE = "Актуальная занятость";

export function buildWorkloadEmbed(input: WorkloadEntry[]): ContainerBuilder {
  const entries = [...input].sort(
    (a, b) => a.positionOrder - b.positionOrder || a.displayName.localeCompare(b.displayName, "ru"),
  );
  const groups = entries.map((entry) => {
    const name = entry.positionName ? `${entry.displayName} — ${entry.positionName}` : entry.displayName;
    const lines = entry.cases.map((item) => {
      const label = item.label.length > 70 ? `${item.label.slice(0, 69)}…` : item.label;
      const link = hyperlink(label, item.url);
      const status = item.statusName ?? "без статуса";
      return `• ${link} — ${status}${item.isOverdue ? " ⚠️" : ""}`;
    });
    return { heading: name, lines };
  });
  return buildBoard(WORKLOAD_BOARD_TITLE, groups, (count) => `… Ещё сотрудников: ${count}`);
}

export const workloadMentions = (entries: WorkloadEntry[]): string[] =>
  entries.map((entry) => mentionOrName(entry.discordUserId, entry.displayName));
