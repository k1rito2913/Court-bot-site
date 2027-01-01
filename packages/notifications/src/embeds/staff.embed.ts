import type { ContainerBuilder } from "discord.js";
import { buildBoard } from "./board";
import { mentionOrName } from "./mention";
import type { StaffPositionView } from "@court/core";

export const STAFF_BOARD_TITLE = "Кадровый состав";

export { BOARD_LIMITS as DISCORD_EMBED_LIMITS } from "./board";

const overflow = (count: number) => `… Ещё должностей: ${count} — не помещаются в сообщение. Полный состав — в панели.`;

export function buildStaffEmbeds(input: { positions: StaffPositionView[] }): ContainerBuilder[] {
  const positions = [...input.positions]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .filter((position) => position.members.length > 0 || !position.displayOptions.hideWhenEmpty);
  const groups = positions.map((position) => {
    const emoji = position.displayOptions.emoji ? `${position.displayOptions.emoji} ` : "";
    return {
      heading: `${emoji}${position.name}`,
      lines: position.members.map((member) => `• ${mentionOrName(member.discordUserId, member.displayName)}`),
    };
  });
  return [buildBoard(STAFF_BOARD_TITLE, groups, overflow, { separateGroups: true })];
}

export function buildStaffEmbed(input: { positions: StaffPositionView[] }): ContainerBuilder {
  return buildStaffEmbeds(input)[0]!;
}
