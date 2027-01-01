export type HearingStatus = "scheduled" | "postponed" | "next" | "completed" | "cancelled";

export type Hearing = {
  id: string;
  caseTitle: string;
  caseUrl: string;
  caseNumber: string;
  court: string;
  courtId: string;
  hearingAt: string;
  place: string | null;
  judge: string | null;
  status: HearingStatus;
  caseStatus: { id: string; name: string; color: string; isTerminal: boolean } | null;
  hearingIsOpen: boolean;
  participants: { name: string; side: string }[];
};

export type CalendarResponse = { generatedAt: string; items: Hearing[] };

export type View = "day" | "week" | "month" | "schedule";

// Виды календаря.
export const VIEWS: { value: View; label: string; compactLabel?: string; key: string; code: string }[] = [
  { value: "day", label: "День", key: "D", code: "KeyD" },
  { value: "week", label: "Неделя", compactLabel: "3 дня", key: "W", code: "KeyW" },
  { value: "month", label: "Месяц", key: "M", code: "KeyM" },
  { value: "schedule", label: "Расписание", key: "A", code: "KeyA" },
];

export const isView = (value: string | null): value is View => VIEWS.some((view) => view.value === value);

// Классы целиком, иначе Tailwind их не найдёт.
export const STATUS_META: Record<
  HearingStatus,
  { label: string; dot: string; text: string; block: string; check: string }
> = {
  scheduled: {
    label: "Назначено",
    dot: "bg-ok",
    text: "text-ok",
    block: "border-ok bg-ok/15 text-ink",
    check: "border-ok bg-ok",
  },
  next: {
    label: "Назначено следующее",
    dot: "bg-info",
    text: "text-info",
    block: "border-info bg-info/15 text-ink",
    check: "border-info bg-info",
  },
  postponed: {
    label: "Отложено",
    dot: "bg-warn",
    text: "text-warn",
    block: "border-warn bg-warn/15 text-ink",
    check: "border-warn bg-warn",
  },
  completed: {
    label: "Завершено",
    dot: "bg-muted",
    text: "text-muted",
    block: "border-faint bg-elevated/60 text-muted",
    check: "border-muted bg-muted",
  },
  cancelled: {
    label: "Отменено",
    dot: "bg-danger",
    text: "text-danger",
    block: "border-danger bg-danger/10 text-muted line-through decoration-danger/60",
    check: "border-danger bg-danger",
  },
};

export const STATUS_ORDER: HearingStatus[] = ["scheduled", "next", "postponed", "completed", "cancelled"];

export const PARTICIPANT_LABELS: Record<string, string> = {
  PLAINTIFF: "Истец / заявитель",
  PROSECUTOR: "Прокурор",
  DEFENDANT: "Ответчик",
  THIRD_PARTY: "Третье лицо",
  REPRESENTATIVE: "Представитель",
  OTHER: "Иной участник",
};

export const HEARING_BLOCK_MINUTES = 60;

export const DAY_MS = 86_400_000;

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function addMonths(date: Date, months: number): Date {
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(date.getDate(), last));
}

export const startOfMonth = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), 1);

export const startOfWeek = (date: Date): Date => addDays(startOfDay(date), -((date.getDay() + 6) % 7));

export const sameDay = (a: Date, b: Date): boolean => dateKey(a) === dateKey(b);

export const isWeekend = (date: Date): boolean => date.getDay() === 0 || date.getDay() === 6;

export function dateKey(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function parseDateKey(value: string | null): Date | null {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(date.getTime()) && dateKey(date) === value ? date : null;
}

export const minutesOfDay = (date: Date): number => date.getHours() * 60 + date.getMinutes();

export type Range = { start: Date; end: Date };

export function eachDay(range: Range): Date[] {
  const days: Date[] = [];
  for (let day = range.start; day < range.end; day = addDays(day, 1)) days.push(day);
  return days;
}

export function monthWeeks(cursor: Date): number {
  const first = startOfMonth(cursor);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
  return Math.ceil((offset + days) / 7);
}

export function visibleRange(view: View, cursor: Date, compact: boolean): Range {
  const day = startOfDay(cursor);
  switch (view) {
    case "day":
      return { start: day, end: addDays(day, 1) };
    case "week": {
      const start = compact ? day : startOfWeek(day);
      return { start, end: addDays(start, compact ? 3 : 7) };
    }
    case "month": {
      const start = startOfWeek(startOfMonth(day));
      return { start, end: addDays(start, monthWeeks(day) * 7) };
    }
    case "schedule":
      return { start: day, end: addMonths(day, 1) };
  }
}

export function step(view: View, cursor: Date, direction: 1 | -1, compact: boolean): Date {
  switch (view) {
    case "day":
      return addDays(cursor, direction);
    case "week":
      return addDays(cursor, direction * (compact ? 3 : 7));
    case "month":
    case "schedule":
      return addMonths(cursor, direction);
  }
}

export function fetchRange(range: Range): Range {
  return { start: startOfMonth(range.start), end: startOfMonth(addMonths(startOfMonth(addDays(range.end, -1)), 1)) };
}

const fmt = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("ru-RU", options);
const stripYear = (value: string) => value.replace(/\s*г\.$/, "").replace(/\s*г\.\s*/, " ");
export const capitalize = (value: string) => value.replace(/^./, (letter) => letter.toUpperCase());

const timeFormat = fmt({ hour: "2-digit", minute: "2-digit" });
export const formatTime = (value: string | Date): string => timeFormat.format(new Date(value));

const shortMonth = (date: Date) => fmt({ month: "short" }).format(date).replace(/\.$/, "");
const longMonthYear = (date: Date) => capitalize(stripYear(fmt({ month: "long", year: "numeric" }).format(date)));

export function periodTitle(view: View, range: Range, cursor: Date): string {
  const first = range.start;
  const last = addDays(range.end, -1);
  if (view === "day") return stripYear(fmt({ day: "numeric", month: "long", year: "numeric" }).format(first));
  if (view === "month") return longMonthYear(cursor);
  if (view === "week" && first.getMonth() === last.getMonth()) return longMonthYear(first);

  if (view === "schedule") {
    const sameYear = first.getFullYear() === last.getFullYear();
    const left = `${first.getDate()} ${shortMonth(first)}${sameYear ? "" : ` ${first.getFullYear()}`}`;
    return `${left} – ${last.getDate()} ${shortMonth(last)} ${last.getFullYear()}`;
  }
  return first.getFullYear() === last.getFullYear()
    ? `${capitalize(shortMonth(first))} – ${shortMonth(last)} ${last.getFullYear()}`
    : `${capitalize(shortMonth(first))} ${first.getFullYear()} – ${shortMonth(last)} ${last.getFullYear()}`;
}

export const weekdayShort = (date: Date): string => fmt({ weekday: "short" }).format(date).toUpperCase();

export const dayLong = (date: Date): string => capitalize(fmt({ weekday: "long", day: "numeric", month: "long" }).format(date));

export const scheduleDayLabel = (date: Date): string => `${shortMonth(date)}, ${fmt({ weekday: "short" }).format(date)}`.toUpperCase();

export const firstOfMonthLabel = (date: Date): string => `${date.getDate()} ${shortMonth(date)}`;

export function timezoneLabel(_date?: Date): string {
  return "МСК";
}

export function plural(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return "заседание";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "заседания";
  return "заседаний";
}

export function safeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export function groupByDay(items: Hearing[]): Map<string, Hearing[]> {
  const map = new Map<string, Hearing[]>();
  for (const item of items) {
    const key = dateKey(item.hearingAt);
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  for (const list of map.values()) list.sort((a, b) => a.hearingAt.localeCompare(b.hearingAt) || a.caseNumber.localeCompare(b.caseNumber));
  return map;
}

export type Placed = { item: Hearing; start: number; end: number; column: number; columns: number; span: number };

// Раскладка заседаний дня.
export function layoutDay(items: Hearing[]): Placed[] {
  const sorted = [...items].sort((a, b) => a.hearingAt.localeCompare(b.hearingAt));
  const placed: Placed[] = [];
  let group: Placed[] = [];
  let lanes: number[] = [];
  let groupEnd = -1;

  const close = () => {
    for (const entry of group) {
      entry.columns = lanes.length;
      const overlaps = (other: Placed) => other.start < entry.end && entry.start < other.end;
      while (
        entry.column + entry.span < entry.columns &&
        !group.some((other) => other.column === entry.column + entry.span && overlaps(other))
      ) {
        entry.span += 1;
      }
    }
    group = [];
    lanes = [];
  };

  for (const item of sorted) {
    const start = minutesOfDay(new Date(item.hearingAt));
    const end = Math.min(start + HEARING_BLOCK_MINUTES, 24 * 60);
    if (start >= groupEnd) close();
    let column = lanes.findIndex((laneEnd) => laneEnd <= start);
    if (column === -1) {
      column = lanes.length;
      lanes.push(end);
    } else {
      lanes[column] = end;
    }
    const entry: Placed = { item, start, end, column, columns: 1, span: 1 };
    group.push(entry);
    placed.push(entry);
    groupEnd = Math.max(groupEnd, end);
  }
  close();
  return placed;
}
