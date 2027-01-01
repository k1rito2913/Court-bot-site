import { courtPartsToUtc, utcToCourtParts } from "@court/core";

const PATTERN = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})[\s,]+(\d{1,2}):(\d{2})$/;

export function parseHearing(raw: string): Date | null {
  const match = PATTERN.exec(raw.trim());
  if (!match) return null;

  const [day, month, year, hour, minute] = match.slice(1).map(Number);
  return courtPartsToUtc({ year: year!, month: month!, day: day!, hour: hour!, minute: minute! });
}

export function formatHearing(value: Date | null): string {
  if (!value) return "";

  const local = utcToCourtParts(value);
  const pad = (n: number): string => String(n).padStart(2, "0");

  return `${pad(local.day)}.${pad(local.month)}.${local.year} ${pad(local.hour)}:${pad(local.minute)}`;
}

export function combineHearing(date: string, time: string): Date | null {
  return parseHearing(`${date} ${time}`);
}

export function splitHearing(value: Date | null): { date: string; time: string } {
  const text = formatHearing(value);
  if (!text) return { date: "", time: "" };

  const [date, time] = text.split(" ");
  return { date: date ?? "", time: time ?? "" };
}

const pad = (n: number): string => String(n).padStart(2, "0");

// Слоты для выбора заседания.
export function hearingDateTimeOptions(
  now: Date,
  currentHearing: string | null = null,
): Array<{ label: string; description: string; value: string }> {
  const result: Array<{ label: string; description: string; value: string }> = [];

  const slot = 30 * 60_000;
  let moment = Math.ceil(now.getTime() / slot) * slot;

  const horizon = moment + 7 * 86_400_000;

  while (result.length < 25 && moment < horizon) {
    const local = utcToCourtParts(moment);

    if (local.hour >= 9 && (local.hour < 21 || (local.hour === 21 && local.minute === 0))) {
      const value = `${pad(local.day)}.${pad(local.month)}.${local.year} ${pad(local.hour)}:${pad(local.minute)}`;

      result.push({ value, label: value, description: "Московское время" });
    }

    moment += slot;
  }

  if (currentHearing && !result.some((option) => option.value === currentHearing)) {
    result.unshift({
      value: currentHearing,
      label: currentHearing,
      description: "Текущее назначенное заседание",
    });
  }

  return result.slice(0, 25);
}
