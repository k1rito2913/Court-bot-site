// Время суда (Москва).
export const COURT_TIME_ZONE = "Europe/Moscow";
export const COURT_UTC_OFFSET_MINUTES = 180;

const OFFSET_MS = COURT_UTC_OFFSET_MINUTES * 60_000;

export interface CourtParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function courtPartsToUtc(parts: Omit<CourtParts, "second"> & { second?: number }): Date | null {
  const { year, month, day, hour, minute } = parts;
  const second = parts.second ?? 0;
  if (![year, month, day, hour, minute, second].every(Number.isInteger)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second) - OFFSET_MS);
  if (Number.isNaN(date.getTime())) return null;
  const back = utcToCourtParts(date);
  if (back.year !== year || back.month !== month || back.day !== day || back.hour !== hour || back.minute !== minute) return null;
  return date;
}

export function utcToCourtParts(value: Date | number | string): CourtParts {
  const time = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  const shifted = new Date(time + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

export function parseCourtMoment(value: string): Date | null {
  const raw = value.trim();
  const local = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (local) {
    const [, y, mo, d, h, mi, s] = local;
    return courtPartsToUtc({ year: Number(y), month: Number(mo), day: Number(d), hour: Number(h), minute: Number(mi), second: Number(s ?? 0) });
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}
