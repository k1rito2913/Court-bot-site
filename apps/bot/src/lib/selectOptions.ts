import type { APISelectMenuOption } from "discord.js";

// Лимиты Discord на SelectMenu.
export const SELECT_LIMITS = {
  options: 25,
  label: 100,
  description: 100,
  value: 100,
} as const;

export function unique<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }

  return result;
}

// Уникальные value для SelectMenu.
export function uniqueOptions<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  toOption: (item: T) => APISelectMenuOption,
): APISelectMenuOption[] {
  return unique(items, keyOf)
    .map(toOption)
    .filter((option) => option.value.length > 0 && option.value.length <= SELECT_LIMITS.value)
    .slice(0, SELECT_LIMITS.options)
    .map((option) => ({
      ...option,
      label: truncate(option.label, SELECT_LIMITS.label),
      ...(option.description
        ? { description: truncate(option.description, SELECT_LIMITS.description) }
        : {}),
    }));
}

export const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
