import { COURT_TIMEZONE } from "@/lib/timezone";

export function formatInZone(value: string | Date | null | undefined, timeZone: string = COURT_TIMEZONE, withTime = true) {
  if (!value) return "";
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    day: "2-digit",
    month: "long",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }),
  }).format(new Date(value));
}

export const ROLE_IN_CASE: Record<string, string> = { JUDGE: "Судья", PRESIDING: "Председательствующий", REPORTER: "Докладчик", SECRETARY: "Секретарь" };
export const SIDE_LABEL: Record<string, string> = {
  PLAINTIFF: "Истец",
  DEFENDANT: "Ответчик",
  APPLICANT: "Заявитель",
  PROSECUTOR: "Государственный обвинитель",
  THIRD_PARTY: "Третье лицо",
  REPRESENTATIVE: "Представитель",
  OTHER: "Участник",
};
export function statusBadgeStyle(color?: string | null) {
  const hex = (color || "5865F2").replace("#", "");
  return { borderColor: `#${hex}55`, background: `#${hex}14`, color: `#${hex}` };
}
