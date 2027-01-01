import { ContainerBuilder, hyperlink } from "discord.js";
import { cardLayout } from "./layout";
import { hearingPlaceLocative, isDiscordId, utcToCourtParts } from "@court/core";

const COLOR = 0x5865f2;

export interface HearingPerson {
  displayName: string;
  discordUserId?: string | null;
}

export interface HearingAnnouncementView {
  caseTitle: string;
  caseUrl: string;
  presidingJudge: HearingPerson | null;
  panelJudges: HearingPerson[];
  secretaries: HearingPerson[];
  plaintiffs: HearingPerson[];
  prosecutor: HearingPerson | null;
  defendants: HearingPerson[];
  hearingAt: Date;
  hearingPlace: string | null;
  isOpen: boolean;
  guardRoleIds: string[];
}

const MONTHS = [
  "ЯНВАРЯ",
  "ФЕВРАЛЯ",
  "МАРТА",
  "АПРЕЛЯ",
  "МАЯ",
  "ИЮНЯ",
  "ИЮЛЯ",
  "АВГУСТА",
  "СЕНТЯБРЯ",
  "ОКТЯБРЯ",
  "НОЯБРЯ",
  "ДЕКАБРЯ",
];

// Дата заседания по Москве.
export function formatHearingDate(when: Date): string {
  const moscow = utcToCourtParts(when);

  const day = moscow.day;
  const month = MONTHS[moscow.month - 1] ?? "";
  const year = moscow.year;
  const hh = String(moscow.hour).padStart(2, "0");
  const mm = String(moscow.minute).padStart(2, "0");

  return `${day} ${month} ${year} года в ${hh}:${mm}`;
}

function person(entry: HearingPerson): string {
  const name = entry.displayName.trim() || "не указан";

  return entry.discordUserId && isDiscordId(entry.discordUserId)
    ? `${name} | <@${entry.discordUserId}>`
    : name;
}

function distinct(people: HearingPerson[]): HearingPerson[] {
  const seen = new Set<string>();

  return people.filter((entry) => {
    const key = entry.discordUserId?.trim() || entry.displayName.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function group(label: string, people: HearingPerson[], numbered = false): string | null {
  const unique = distinct(people);
  if (unique.length === 0) return null;

  const withNumber = numbered && unique.length > 1;

  return unique
    .map((entry, index) => `**${label}${withNumber ? ` №${index + 1}` : ""}:** ${person(entry)}`)
    .join("\n");
}

// Текст объявления.
export function buildHearingText(view: HearingAnnouncementView): string {
  const place = hearingPlaceLocative(view.hearingPlace);

  const head = `## ${hyperlink(truncate(view.caseTitle, 200), view.caseUrl)}`;

  const roster = [
    group("Председательствующий судья", view.presidingJudge ? [view.presidingJudge] : []),
    group("Судья коллегии", view.panelJudges),
    group("Судебный секретарь", view.secretaries),
    group("Истец", view.plaintiffs, true),
    group("Государственный обвинитель", view.prosecutor ? [view.prosecutor] : []),
    group("Ответчик", view.defendants, true),
  ].filter((value): value is string => value !== null);

  const kind = view.isOpen ? "Открытое судебное заседание" : "Закрытое судебное заседание";
  const where = place ? ` в ${place}` : "";
  const announcement = `**${kind} назначено на ${formatHearingDate(view.hearingAt)}${where}.**`;

  const guards =
    view.guardRoleIds.length > 0
      ? view.guardRoleIds.map((id) => `<@&${id}>`).join(" ") +
        " Обеспечить порядок и охрану зала судебных заседаний на время проведения заседания."
      : null;

  return [head, roster.join("\n\n"), announcement, guards].filter(Boolean).join("\n\n");
}

export function buildHearingAnnouncementEmbed(view: HearingAnnouncementView): ContainerBuilder {
  const [header, ...body] = truncate(buildHearingText(view), 4_000).split("\n\n");
  return cardLayout({ color: COLOR, header, body: body.join("\n\n") });
}

// Лимит 2000 символов.
export function buildHearingMessage(view: HearingAnnouncementView): string {
  return truncate(buildHearingText(view), 1_900);
}

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

const cancellationTitle = (view: HearingAnnouncementView) => `## ${hyperlink(truncate(view.caseTitle, 200), view.caseUrl)}`;
const CANCELLATION = "**Судебное заседание отменено.**";

// Уведомляем участников только в отдельном сообщении в общем канале.
export function buildHearingCancelledText(view: HearingAnnouncementView): string {
  const mentions = [
    ...new Set([
      ...[
        view.presidingJudge,
        ...view.panelJudges,
        ...view.secretaries,
        ...view.plaintiffs,
        view.prosecutor,
        ...view.defendants,
      ]
        .filter((entry): entry is HearingPerson => entry !== null)
        .map((entry) => entry.discordUserId)
        .filter((id): id is string => typeof id === "string" && isDiscordId(id))
        .map((id) => `<@${id}>`)
    ]),
  ];

  const who = mentions.length > 0 ? `\n\n${mentions.join(" ")}` : "";

  return `${cancellationTitle(view)}\n\n${CANCELLATION}${who}`;
}

export function buildHearingCancelledEmbed(view: HearingAnnouncementView): ContainerBuilder {
  return cardLayout({ color: 0x99_2d_22, header: cancellationTitle(view), body: CANCELLATION });
}
