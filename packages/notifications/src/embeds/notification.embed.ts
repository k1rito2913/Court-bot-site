import { type ContainerBuilder, escapeMarkdown } from "discord.js";
import { cardLayout } from "./layout";
import { formatHearingMoment } from "@court/core";
import type { PendingNotificationRecord } from "@court/core";
import { isDiscordId } from "@court/shared";

const COLOR = 0x5865f2;

// Текст над embed.
const LEAD_LINES: Record<string, string> = {
  JUDGE_ASSIGNED: "Вы были назначены на обращение",
  COLLEGIAL_JUDGE_ASSIGNED: "Вы включены в коллегию по обращению",
  CASE_STALE: "По обращению нет движения",
  CASE_MESSAGE: "Новое сообщение по обращению",
  DEADLINE_SOON: "Истекает срок ответа",
  DEADLINE_OVERDUE: "Просрочен срок ответа",
  PARSER_ERROR: "Парсер не отвечает",
  PARSER_RECOVERED: "Парсер снова работает",
};

const str = (payload: Record<string, unknown>, key: string): string | null => {
  const value = payload[key];
  return typeof value === "string" && value.trim() ? value : null;
};

export function leadLineFor(notification: PendingNotificationRecord): string | null {
  if (notification.eventType === "CASE_CREATED") return caseCreatedLine(notification.payload);
  return LEAD_LINES[notification.eventType] ?? null;
}

function caseCreatedLine(payload: Record<string, unknown>): string {
  if (payload.listedAsCase === false) return "Поступила новая юр. реабилитация";
  const section = str(payload, "sectionName");
  return section ? `Поступило новое обращение в ${section}` : "Поступило новое обращение";
}

export function mentionsFor(notification: PendingNotificationRecord): string[] {
  const assignee = str(notification.payload, "assigneeDiscordId");
  if (assignee) return [`<@${assignee}>`];

  const override = notification.payload.overrideMentions;
  if (!Array.isArray(override)) return [];

  return override
    .filter((value): value is string => typeof value === "string")
    .map(toMention)
    .filter((value): value is string => value !== null);
}

export interface ForumTopicDetails {
  authorName?: string | null;
  postedAt?: Date | null;
}

function overdueDuration(elapsedMs: number): string {
  const totalMinutes = Math.floor(elapsedMs / 60_000);
  if (totalMinutes < 1) return "менее минуты";
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  return [days && `${days} д.`, hours && `${hours} ч.`, minutes && `${minutes} мин.`].filter(Boolean).join(" ");
}

export function buildNotificationEmbed(
  notification: PendingNotificationRecord,
  topic: ForumTopicDetails | null = null,
): ContainerBuilder {
  const { payload } = notification;
  const title = str(payload, "caseTitle") ?? "Обращение";
  const url = str(payload, "caseUrl");

  const body: string[] = [];

  const footer = footerFor(notification);
  if (url) body.push(url);

  if (notification.eventType === "CASE_CREATED") {
    const author = topic?.authorName?.trim();
    const postedAt = topic?.postedAt ? new Date(topic.postedAt) : null;
    const date = postedAt && !Number.isNaN(postedAt.getTime()) ? `${formatHearingMoment(postedAt)} МСК` : "не указана";
    body.push(`**Автор:** ${author ? escapeMarkdown(truncate(author, 200)) : "не указан"}\n**Дата подачи:** ${date}`);
  }

  if (notification.eventType === "DEADLINE_SOON" || notification.eventType === "DEADLINE_OVERDUE") {
    const dueAt = str(payload, "dueAt");
    const date = dueAt ? new Date(dueAt) : null;
    if (date && !Number.isNaN(date.getTime())) {
      const deadline = `${formatHearingMoment(date)} МСК`;
      const elapsed = Date.now() - date.getTime();
      if (notification.eventType === "DEADLINE_OVERDUE" && elapsed >= 0) {
        body.push(`**Ответить нужно было до:** ${deadline}\n-# **Просрочка:** ${overdueDuration(elapsed)}`);
      } else {
        body.push(`**Ответить до:** ${deadline}`);
      }
    }
  }

  return cardLayout({ color: COLOR, header: `## ${escapeMarkdown(truncate(title, 240))}`, body, footer: footer ?? undefined });
}

export function reassignmentLine(notification: PendingNotificationRecord): string | null {
  const assignee = str(notification.payload, "assigneeDiscordId");
  return assignee && isDiscordId(assignee) ? `<@${assignee}> — Вы были назначены на обращение.` : null;
}

export function buildReassignmentEmbed(notification: PendingNotificationRecord): ContainerBuilder {
  const actor = str(notification.payload, "actorDiscordId");
  const line = actor && isDiscordId(actor)
    ? `<@${actor}> — Переназначил Вас на обращение.`
    : "Вас переназначили на обращение.";
  return cardLayout({ color: COLOR, header: "### Переназначение", body: line });
}

function footerFor(notification: PendingNotificationRecord): string | null {
  const { payload, eventType } = notification;

  if (eventType === "JUDGE_ASSIGNED" || eventType === "COLLEGIAL_JUDGE_ASSIGNED") {
    const actor = str(payload, "actorDiscordId");
    const section = str(payload, "sectionName");
    const where = section ? ` в ${section}` : "";

    if (!actor) return null;

    return eventType === "COLLEGIAL_JUDGE_ASSIGNED"
      ? `<@${actor}> включил Вас в коллегию по обращению${where}.`
      : `<@${actor}> — Назначил Вас на обращение${where}.`;
  }

  if (eventType === "CASE_STALE") {
    const hours = payload.idleHours;
    return typeof hours === "number" ? `**Без движения:** ${hours} ч.` : null;
  }

  if (eventType === "PARSER_ERROR") {
    const error = str(payload, "error");
    return error ? truncate(error, 500) : null;
  }

  return null;
}

function toMention(raw: string): string | null {
  const [kind, id] = raw.split(":");
  if (!id) return null;
  return kind === "role" ? `<@&${id}>` : `<@${id}>`;
}

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
