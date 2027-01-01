import { COURT_TIME_ZONE } from "./court-time";
import { hearingPlaceLabel } from "./hearingPlaces";

// Правила заседаний.
export const HEARING_MIN_LEAD_HOURS = 13;

export const HEARING_MIN_GAP_MINUTES = 60;

export interface ScheduledHearing {
  caseId: string;
  caseTitle: string;
  hearingAt: Date;
}

export { COURT_TIME_ZONE, COURT_UTC_OFFSET_MINUTES, parseCourtMoment } from "./court-time";

export function formatHearingMoment(value: Date, timeZone: string = COURT_TIME_ZONE): string {
  const options: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  };
  try {
    return new Intl.DateTimeFormat("ru-RU", { ...options, timeZone }).format(value);
  } catch {
    return new Intl.DateTimeFormat("ru-RU", { ...options, timeZone: "UTC" }).format(value);
  }
}

export function hearingLeadTimeProblem(hearingAt: Date, now: Date, timeZone?: string): string | null {
  const earliest = now.getTime() + HEARING_MIN_LEAD_HOURS * 3_600_000;
  if (hearingAt.getTime() >= earliest) return null;

  return (
    `Заседание назначается не раньше чем через ${HEARING_MIN_LEAD_HOURS} ч от текущего времени — ` +
    `ближайшее возможное: ${formatHearingMoment(new Date(earliest), timeZone)}.`
  );
}

export function findHearingClash(hearingAt: Date, others: ScheduledHearing[]): ScheduledHearing | null {
  const gap = HEARING_MIN_GAP_MINUTES * 60_000;
  return others.find((other) => Math.abs(other.hearingAt.getTime() - hearingAt.getTime()) < gap) ?? null;
}

export function hearingClashProblem(clash: ScheduledHearing, place: string, timeZone?: string): string {
  const gap = HEARING_MIN_GAP_MINUTES * 60_000;
  const label = hearingPlaceLabel(place) ?? place;

  return (
    `В месте «${label}» уже назначено заседание на ${formatHearingMoment(clash.hearingAt, timeZone)} ` +
    `(«${clash.caseTitle}»). Заседание длится не меньше часа: здесь можно назначить не позже ` +
    `${formatHearingMoment(new Date(clash.hearingAt.getTime() - gap), timeZone)} или не раньше ` +
    `${formatHearingMoment(new Date(clash.hearingAt.getTime() + gap), timeZone)}, либо выбрать другое место.`
  );
}
