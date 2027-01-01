import { userMention } from "discord.js";
import { isDiscordId } from "@court/core";

// Упоминание или имя.
export function mentionOrName(discordUserId: string, displayName?: string | null): string {
  if (isDiscordId(discordUserId)) return userMention(discordUserId);
  return displayName?.trim() || "участник без Discord";
}
