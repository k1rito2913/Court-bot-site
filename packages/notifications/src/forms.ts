import { type ContainerBuilder, MediaGalleryBuilder } from "discord.js";
import { cardLayout } from "./embeds/layout";
import { isDiscordId } from "@court/shared";
import type { DeliveryResult, MessageDelivery } from "./delivery";

export interface FormAnswerView {
  label: string;
  text: string;
  imageUrl?: string | null;
}

export interface FormResponseView {
  formTitle: string;
  authorName: string | null;
  authorUserName: string | null;
  authorDiscordId: string | null;
  authorAvatarUrl: string | null;
  answers: FormAnswerView[];
  createdAt: Date;
  url?: string | null;
}

// Куда уходит ответ: канал или форум, через бота (channelId) или вебхук.
export interface FormTarget {
  kind: "TEXT" | "FORUM";
  channelId: string | null;
  webhookUrl: string | null;
  mentions: string[];
  text: string | null;
}

const MAX_TEXT = 4_000;
const MAX_MEDIA = 10;
const MAX_NAME = 256;
const COLOR = 0x5865f2;
const TRUNCATED_TEXT = "_Ответ показан не полностью — весь текст в панели._";

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, Math.max(0, max - 1)).replace(/[\uD800-\uDBFF]$/, "")}…` : text);

function buildFormResponseComponents(view: FormResponseView, contentLength = 0): ContainerBuilder[] {
  const signedIn = view.authorDiscordId !== null && isDiscordId(view.authorDiscordId);
  const authorText = signedIn
    ? `<@${view.authorDiscordId}>${view.authorUserName ? ` \`${view.authorUserName}\`` : ""}`
    : "Без авторизации";
  const answered = view.answers.filter((answer) => Boolean(answer.imageUrl) || answer.text.trim() !== "");
  const images = answered
    .map((answer) => answer.imageUrl)
    .filter((url): url is string => Boolean(url?.startsWith("https://")))
    .slice(0, MAX_MEDIA);

  const header = `## ${clip(view.formTitle, MAX_NAME)}`;
  const author = `**Автор:** ${authorText}`;
  const available = MAX_TEXT - contentLength - header.length - author.length;
  const limit = available - `-# ${TRUNCATED_TEXT}`.length;
  let answers = "";
  let footer: string | undefined;
  for (const answer of answered) {
    const label = clip(answer.label.trim() || "Вопрос", MAX_NAME);
    const heading = `${answers ? "\n\n" : ""}**${label}**\n`;
    const value = answer.imageUrl ? `[Открыть изображение](${answer.imageUrl})` : answer.text.trim();
    const remaining = limit - answers.length - heading.length;
    if (value.length > remaining) {
      if (!answer.imageUrl && remaining > 0) answers += heading + clip(value, remaining);
      footer = TRUNCATED_TEXT;
      break;
    }
    answers += heading + value;
  }

  if (!footer && view.url) {
    const url = view.url.replace(/^https?:\/\//, "");
    if (answers.length + `-# ${url}`.length <= available) footer = url;
  }
  const container = cardLayout({ color: COLOR, header, body: [author, answers], footer });
  if (images.length > 0) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(...images.map((url) => ({ media: { url } }))),
    );
  }
  return [container];
}

export function buildFormResponseEmbeds(view: FormResponseView): ContainerBuilder[] {
  return buildFormResponseComponents(view);
}

// Упоминания ролей и свой текст одной строкой, как в уведомлениях.
export function formContent(target: Pick<FormTarget, "mentions" | "text">): string | undefined {
  const mentions = target.mentions
    .map((mention) => {
      const [kind, id] = mention.split(":");
      if (!id || !isDiscordId(id)) return null;
      return kind === "role" ? `<@&${id}>` : kind === "user" ? `<@${id}>` : null;
    })
    .filter(Boolean)
    .join(" ");
  const content = [mentions, target.text?.trim()].filter(Boolean).join(" — ");
  return content ? content.slice(0, 2000) : undefined;
}

export const formThreadName = (view: Pick<FormResponseView, "formTitle" | "authorName">): string =>
  clip([view.formTitle.trim(), view.authorName?.trim()].filter(Boolean).join(" — ") || "Ответ на форму", 100);

// Отправка ответа в одну цель тем же способом, что и уведомления: бот или вебхук.
export async function deliverFormResponse(delivery: MessageDelivery, target: FormTarget, view: FormResponseView): Promise<DeliveryResult> {
  const content = formContent(target);
  const embeds = buildFormResponseComponents(view, content?.length ?? 0);
  const thread = formThreadName(view);

  if (target.webhookUrl) {
    if (!delivery.sendToWebhook) return { ok: false, messageId: null, retryable: false, error: "отправка через вебхук недоступна" };
    const sent = await delivery.sendToWebhook(target.webhookUrl, embeds, content, target.kind === "FORUM" ? thread : undefined, thread);
    if (!sent.ok && target.kind === "FORUM" && sent.error === "webhook:400") {
      return delivery.sendToWebhook(target.webhookUrl, embeds, content, undefined, thread);
    }
    return sent;
  }

  if (!target.channelId) return { ok: false, messageId: null, retryable: false, error: "канал не выбран" };
  return target.kind === "FORUM"
    ? delivery.sendToForum(target.channelId, thread, embeds, content)
    : delivery.send(target.channelId, embeds, content);
}
