export const DISCORD_ID_PATTERN = /^\d{17,20}$/;
export const DISCORD_ID_MESSAGE = "Discord ID — это 17–20 цифр";
export const isDiscordId = (value: string): boolean => DISCORD_ID_PATTERN.test(value);

export const CASE_TITLE_MAX = 300;
export const EXTERNAL_NAME_MAX = 120;
export const STATUS_NAME_MAX = 100;

export function parseDiscordIdList(raw: string | null | undefined): string[] {
  const ids = (raw ?? "")
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => DISCORD_ID_PATTERN.test(part));
  return [...new Set(ids)];
}
