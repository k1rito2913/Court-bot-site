import { ContainerBuilder, escapeMarkdown } from "discord.js";
import { cardLayout } from "./layout";

export const subjectLine = (nickname: string, passport: string | null): string =>
  passport ? `${nickname} | ${passport}` : nickname;

export const employeeLine = (discordUserId: string, nickname: string | null): string => {
  const name = nickname?.trim();
  return name ? `${escapeMarkdown(name)} | <@${discordUserId}>` : `<@${discordUserId}>`;
};

export const amountLine = (cents: number, currency = ""): string =>
  `${(cents / 100).toLocaleString("ru-RU", { minimumFractionDigits: 0 })} ${currency}`;

export interface RehabilitationPostView {
  submittedByDiscordId: string;
  submittedByName: string | null;
  subjectNickname: string;
  subjectPassport: string | null;
  amountCents: number;
  documentUrl: string;
  createdAt: Date;
}

export function buildRehabilitationPostEmbed(view: RehabilitationPostView): ContainerBuilder {
  return cardLayout({
    color: 0x57f287,
    header: "## Юридическая реабилитация",
    body: [
      `**Судья:** ${employeeLine(view.submittedByDiscordId, view.submittedByName)}\n**Реабилитирован:** ${subjectLine(view.subjectNickname, view.subjectPassport)}`,
      `**Оплачено:** $${amountLine(view.amountCents)}\n**Заявление:** ${view.documentUrl}`,
    ],
    footer: `<t:${Math.floor(view.createdAt.getTime() / 1000)}:F>`,
  });
}

export interface ParolePostView {
  submittedByDiscordId: string;
  submittedByName: string | null;
  subjectNickname: string;
  subjectPassport: string | null;
  articles: string;
  amountCents: number;
  documentUrl: string;
  createdAt: Date;
}

export function buildParolePostEmbed(view: ParolePostView): ContainerBuilder {
  return cardLayout({
    color: 0x3498db,
    header: "## УДО",
    body: [
      `**Судья:** ${employeeLine(view.submittedByDiscordId, view.submittedByName)}\n**Освобождён:** ${subjectLine(view.subjectNickname, view.subjectPassport)}`,
      `**Статьи:** ${view.articles.replace(/\s*[\r\n]+\s*/g, " ").trim().slice(0, 1024)}`,
      `**Оплачено:** ${amountLine(view.amountCents)}\n**Заявление:** ${view.documentUrl}`,
    ],
    footer: `<t:${Math.floor(view.createdAt.getTime() / 1000)}:F>`,
  });
}
