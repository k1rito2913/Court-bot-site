import { COURT_TIME_ZONE, COURT_UTC_OFFSET_MINUTES, utcToCourtParts } from "@court/core/court-time";

export const MOSCOW_TZ = COURT_TIME_ZONE;
const OFFSET_MS = COURT_UTC_OFFSET_MINUTES * 60_000;

const pad = (n: number) => String(n).padStart(2, "0");

// Московское время.
export function moscowWall(value: string | number | Date): Date {
  const p = utcToCourtParts(value);
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

export const moscowNow = (): Date => moscowWall(Date.now());

export function wallToIso(date: Date): string {
  const utc = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds());
  return new Date(utc - OFFSET_MS).toISOString();
}

export function wallString(value: string | number | Date): string {
  const d = utcToCourtParts(value);
  return `${d.year}-${pad(d.month)}-${pad(d.day)}T${pad(d.hour)}:${pad(d.minute)}:${pad(d.second)}`;
}

const OFFSET_SUFFIX = `+${pad(COURT_UTC_OFFSET_MINUTES / 60)}:00`;
export const moscowDayStart = (day: string): string => new Date(`${day}T00:00:00${OFFSET_SUFFIX}`).toISOString();
export const moscowDayEnd = (day: string): string => new Date(`${day}T23:59:59.999${OFFSET_SUFFIX}`).toISOString();

export const moscowDayKey = (value: string | number | Date): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: MOSCOW_TZ }).format(new Date(value));
