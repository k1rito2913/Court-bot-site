export const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
export const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
export const DEFAULT_TIME = "12:00";

export const pad = (n: number) => String(n).padStart(2, "0");
export const toIsoDate = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

export function parseIsoDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) } : null;
}

export const datePart = (value: string) => value.slice(0, 10);
export const timePart = (value: string) => /T(\d{2}:\d{2})/.exec(value)?.[1] ?? "";

export function formatDateField(value: string, withTime = false) {
  const date = parseIsoDate(value);
  if (!date) return "";
  const text = `${pad(date.d)}.${pad(date.m + 1)}.${date.y}`;
  return withTime ? `${text} ${timePart(value) || DEFAULT_TIME}` : text;
}

export function parseDateField(text: string, withTime = false, fallbackTime = DEFAULT_TIME) {
  const match = /^\s*(\d{1,2})[.,/\-\s]+(\d{1,2})[.,/\-\s]+(\d{4})(?:[\s,T]+(\d{1,2})[:.\s](\d{2}))?\s*$/.exec(text);
  if (!match) return null;
  const d = Number(match[1]);
  const m = Number(match[2]) - 1;
  const y = Number(match[3]);
  const date = new Date(Date.UTC(y, m, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m || date.getUTCDate() !== d) return null;
  if (!withTime) return match[4] === undefined ? toIsoDate(y, m, d) : null;
  if (match[4] === undefined) return `${toIsoDate(y, m, d)}T${fallbackTime}`;
  const hours = Number(match[4]);
  const minutes = Number(match[5]);
  if (hours > 23 || minutes > 59) return null;
  return `${toIsoDate(y, m, d)}T${pad(hours)}:${pad(minutes)}`;
}

export type MonthView = { y: number; m: number };
export type CalendarDay = { iso: string; day: number; outside: boolean };

export function shiftMonth(view: MonthView, delta: number): MonthView {
  const date = new Date(Date.UTC(view.y, view.m + delta, 1));
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() };
}

export function monthGrid(view: MonthView): CalendarDay[] {
  const offset = (new Date(Date.UTC(view.y, view.m, 1)).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => {
    const date = new Date(Date.UTC(view.y, view.m, 1 - offset + i));
    return { iso: toIsoDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()), day: date.getUTCDate(), outside: date.getUTCMonth() !== view.m };
  });
}

export function outOfRange(iso: string, min?: string, max?: string): boolean {
  const minDay = min ? datePart(min) : "";
  const maxDay = max ? datePart(max) : "";
  return Boolean((minDay && iso < minDay) || (maxDay && iso > maxDay));
}

export const minuteOptions = (current: string) => Array.from(new Set([...Array.from({ length: 12 }, (_, i) => pad(i * 5)), current])).sort();
export const hourOptions = () => Array.from({ length: 24 }, (_, h) => pad(h));
