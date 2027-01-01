import type { ChatInputCommandInteraction } from "discord.js";
import type { StaffPositionView } from "@court/core";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function findPosition(positions: StaffPositionView[], value: string): StaffPositionView | null {
  const needle = value.trim().toLowerCase();

  if (UUID.test(value)) return positions.find((p) => p.id === value) ?? null;

  return (
    positions.find((p) => p.name.toLowerCase() === needle) ??
    positions.find((p) => p.name.toLowerCase().includes(needle)) ??
    null
  );
}

export function positionNotFound(positions: StaffPositionView[], value: string): string {
  if (positions.length === 0) {
    return "На сервере пока нет ни одной должности. Создайте: `/состав группа создать`.";
  }

  return (
    `Должность «${value}» не найдена. Доступные: ${positions.map((p) => p.name).join(", ")}.\n` +
    "Выбирайте вариант из подсказки — так надёжнее."
  );
}

export type { ChatInputCommandInteraction };
