import { createHash } from "node:crypto";
import { REST } from "@discordjs/rest";
import { ComponentType, Routes, type APIMessage, type APIMessageTopLevelComponent, type ContainerBuilder } from "discord.js";
import type { ArtifactRecorder, ArtifactTrack } from "@court/core";
import { cardComponents, componentEdit, componentMessage, existingComponents } from "./message-components";

export interface DeliveryResult {
  ok: boolean;
  messageId: string | null;
  threadId?: string | null;
  retryable: boolean;
  error: string | null;
}

export type MessageComponents = APIMessageTopLevelComponent[];

export interface SendOptions {
  idempotencyKey?: string | null;
  replyToMessageId?: string | null;
  track?: ArtifactTrack | null;
}

export interface TextOptions extends SendOptions {
  allowUserMentions?: boolean;
  suppressEmbeds?: boolean;
}

export interface MessageDelivery {
  send(
    channelId: string,
    embed: ContainerBuilder | ContainerBuilder[],
    content?: string,
    components?: MessageComponents,
    options?: SendOptions,
  ): Promise<DeliveryResult>;
  sendText(channelId: string, content: string, options?: TextOptions): Promise<DeliveryResult>;
  sendToForum(
    channelId: string,
    threadName: string,
    embed: ContainerBuilder | ContainerBuilder[],
    content?: string,
    components?: MessageComponents,
    options?: SendOptions,
  ): Promise<DeliveryResult>;
  trimEmbeds(channelId: string, messageId: string, keep: number): Promise<DeliveryResult>;
  replaceWithEmbed(
    channelId: string,
    messageId: string,
    embed: ContainerBuilder,
  ): Promise<DeliveryResult>;
  edit(
    channelId: string,
    messageId: string,
    embed: ContainerBuilder | ContainerBuilder[],
    components?: MessageComponents,
  ): Promise<DeliveryResult>;
  remove(channelId: string, messageId: string): Promise<DeliveryResult>;
  rewrite(channelId: string, messageId: string, embeds: ContainerBuilder[], content: string): Promise<DeliveryResult>;
  replaceEmbed(
    channelId: string,
    messageId: string,
    index: number,
    embed: ContainerBuilder,
  ): Promise<DeliveryResult>;

    createThread(
    channelId: string,
    messageId: string,
    name: string,
  ): Promise<DeliveryResult>;

  // Отправка через вебхук Discord. threadName — новая публикация в форуме.
  // forumName — название публикации, если вебхук окажется в форум-канале.
  sendToWebhook?(
    webhookUrl: string,
    embed: ContainerBuilder | ContainerBuilder[],
    content?: string,
    threadName?: string,
    forumName?: string,
  ): Promise<DeliveryResult>;

  // Правка сообщения, отправленного этим же вебхуком.
  editWebhookMessage?(
    webhookUrl: string,
    messageId: string,
    embed: ContainerBuilder | ContainerBuilder[],
    content?: string,
  ): Promise<DeliveryResult>;

  readForumThread?(threadId: string): Promise<ForumThreadRead>;
  setThreadTags?(threadId: string, tagIds: string[], state: { archived: boolean }): Promise<DeliveryResult>;
}

export interface ForumThreadState {
  appliedTags: string[];
  availableTags: { id: string; name: string }[];
  archived: boolean;
}

export type ForumThreadRead =
  | { ok: true; thread: ForumThreadState | null }
  | { ok: false; retryable: boolean; error: string | null };

// Только вебхуки Discord: адрес вводит пользователь панели.
export const DISCORD_WEBHOOK = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[\w-]{20,}$/;

const THREAD_TYPES = new Set([10, 11, 12]);
const FORUM_TYPES = new Set([15, 16]);
const FORUM_TAGS_TTL_MS = 60_000;

const UNKNOWN_MESSAGE = 10008;
const UNKNOWN_CHANNEL = 10003;
const MISSING_ACCESS = 50_001;
const MISSING_PERMISSIONS = 50_013;

// Ошибки, которые чинит администратор.
export const PERMANENT_DELIVERY_ERRORS = new Set([
  `discord:${UNKNOWN_CHANNEL}`,
  `discord:${UNKNOWN_MESSAGE}`,
  `discord:${MISSING_ACCESS}`,
  `discord:${MISSING_PERMISSIONS}`,
]);

interface DiscordErrorLike {
  code?: number;
  status?: number;
  message?: string;
}

// Доставка через REST.
const replyTo = (messageId: string | null | undefined) =>
  messageId
    ? { message_reference: { message_id: messageId, fail_if_not_exists: false } }
    : {};

// nonce до 25 символов.
const NONCE_LIMIT = 25;

const enforceNonce = (key: string | null | undefined) => {
  if (!key) return {};

  const digest = createHash("sha256").update(key).digest("hex");
  const nonce = BigInt(`0x${digest.slice(0, 32)}`).toString(36).slice(0, NONCE_LIMIT);

  return { nonce, enforce_nonce: true };
};

export class DiscordRestDelivery implements MessageDelivery {
  private readonly rest: REST;
  private readonly forumTags = new Map<string, { at: number; tags: { id: string; name: string }[] | null }>();


  constructor(
    token: string,
    private readonly recorder: ArtifactRecorder | null = null,
  ) {
    this.rest = new REST({ version: "10", timeout: 15_000 }).setToken(token);
  }

  private async remember(
    track: ArtifactTrack | null | undefined,
    data: {
      channelId: string;
      messageId: string | null;
      parentChannelId?: string | null;
      threadId?: string | null;
      body: unknown;
    },
  ): Promise<void> {
    if (!track || !this.recorder || !data.messageId) return;
    try {
      await this.recorder.record({ ...track, ...data });
    } catch {
      // Регистратор пишет причину сам.
    }
  }

    async createThread(
      channelId: string,
      messageId: string,
      name: string,
    ): Promise<DeliveryResult> {
      try {
        const response = (await this.rest.post(
          `/channels/${channelId}/messages/${messageId}/threads`,
          {
            body: {
              name: name.slice(0, 100) || "Обсуждение",
              auto_archive_duration: 1440,
            },
          },
        )) as { id: string };

        return {
          ok: true,
          messageId,
          threadId: response.id,
          retryable: false,
          error: null,
        };
      } catch (err) {
        return this.toResult(err);
      }
    }

  async send(
    channelId: string,
    embed: ContainerBuilder | ContainerBuilder[],
    content?: string,
    components?: MessageComponents,
    options: SendOptions = {},
  ): Promise<DeliveryResult> {
    try {
      const message = { ...componentMessage(embed, content, components), ...replyTo(options.replyToMessageId) };
      const response = (await this.rest.post(Routes.channelMessages(channelId), {
        body: { ...message, ...enforceNonce(options.idempotencyKey) },
      })) as { id: string };

      await this.remember(options.track, { channelId, messageId: response.id, body: message });
      return { ok: true, messageId: response.id, retryable: false, error: null };
    } catch (err) {
      return this.toResult(err);
    }
  }

  async sendText(
    channelId: string,
    content: string,
    options: TextOptions = {},
  ): Promise<DeliveryResult> {
    const parse = options.allowUserMentions ? ["roles", "users"] : ["roles"];

    const suppressEmbeds = options.suppressEmbeds ?? true;

    const message = {
      content,
      ...(suppressEmbeds ? { flags: 1 << 2 } : {}),
      ...replyTo(options.replyToMessageId),
      allowed_mentions: { parse },
    };

    try {
      const response = (await this.rest.post(Routes.channelMessages(channelId), {
        body: { ...message, ...enforceNonce(options.idempotencyKey) },
      })) as { id: string };

      await this.remember(options.track, { channelId, messageId: response.id, body: message });
      return { ok: true, messageId: response.id, retryable: false, error: null };
    } catch (err) {
      return this.toResult(err);
    }
  }

  

  async sendToForum(
    channelId: string,
    threadName: string,
    embed: ContainerBuilder | ContainerBuilder[],
    content?: string,
    components?: MessageComponents,
    options: SendOptions = {},
  ): Promise<DeliveryResult> {
    try {
      const body = {
        name: threadName.slice(0, 100) || "Уведомление",
        message: componentMessage(embed, content, components),
      };
      const response = (await this.rest.post(Routes.threads(channelId), { body })) as { id: string };

      await this.remember(options.track, {
        channelId: response.id,
        parentChannelId: channelId,
        messageId: response.id,
        threadId: response.id,
        body,
      });

      return {
        ok: true,
        messageId: response.id,
        threadId: response.id,
        retryable: false,
        error: null,
      };
    } catch (err) {
      return this.toResult(err);
    }
  }

  async sendToWebhook(
    webhookUrl: string,
    embed: ContainerBuilder | ContainerBuilder[],
    content?: string,
    threadName?: string,
    forumName?: string,
  ): Promise<DeliveryResult> {
    if (!DISCORD_WEBHOOK.test(webhookUrl)) {
      return { ok: false, messageId: null, retryable: false, error: "webhook:invalid_url" };
    }

    const plain = Array.isArray(embed) && embed.length === 0;
    const body = (name?: string) => ({
      ...(plain
        ? { content: content?.slice(0, 2000), allowed_mentions: { parse: ["roles", "users"] } }
        : componentMessage(embed, content)),
      ...(name ? { thread_name: name.slice(0, 100) || "Уведомление" } : {}),
    });
    const post = (name?: string) =>
      fetch(`${webhookUrl}?wait=true${plain ? "" : "&with_components=true"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body(name)),
        signal: AbortSignal.timeout(15_000),
      });

    try {
      let response = await post(threadName);
      // Вебхук форум-канала без названия публикации Discord не принимает (код 220001).
      if (response.status === 400 && !threadName && forumName) {
        const error = (await response.json().catch(() => null)) as { code?: number } | null;
        if (error?.code === 220001) response = await post(forumName);
      }
      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        return { ok: false, messageId: null, retryable, error: `webhook:${response.status}` };
      }
      const message = (await response.json()) as { id?: string; channel_id?: string };
      return { ok: true, messageId: message.id ?? null, threadId: message.channel_id ?? null, retryable: false, error: null };
    } catch (err) {
      return { ok: false, messageId: null, retryable: true, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async editWebhookMessage(
    webhookUrl: string,
    messageId: string,
    embed: ContainerBuilder | ContainerBuilder[],
    content?: string,
  ): Promise<DeliveryResult> {
    if (!DISCORD_WEBHOOK.test(webhookUrl)) {
      return { ok: false, messageId: null, retryable: false, error: "webhook:invalid_url" };
    }
    try {
      const response = await fetch(`${webhookUrl}/messages/${messageId}?with_components=true`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(componentEdit(cardComponents(embed, content), true)),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        return { ok: false, messageId: null, retryable, error: `webhook:${response.status}` };
      }
      return { ok: true, messageId, retryable: false, error: null };
    } catch (err) {
      return { ok: false, messageId: null, retryable: true, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async edit(
    channelId: string,
    messageId: string,
    embed: ContainerBuilder | ContainerBuilder[],
    components?: MessageComponents,
  ): Promise<DeliveryResult> {
    try {
      const response = (await this.rest.patch(Routes.channelMessage(channelId, messageId), {
        body: componentEdit(cardComponents(embed, undefined, components)),
      })) as { id: string };

      return { ok: true, messageId: response.id, retryable: false, error: null };
    } catch (err) {
      return this.toResult(err);
    }
  }

  async replaceWithEmbed(
    channelId: string,
    messageId: string,
    embed: ContainerBuilder,
  ): Promise<DeliveryResult> {
    return this.edit(channelId, messageId, embed);
  }

  async trimEmbeds(channelId: string, messageId: string, keep: number): Promise<DeliveryResult> {
    try {
      const route = Routes.channelMessage(channelId, messageId);
      const components = existingComponents(await this.rest.get(route) as APIMessage);
      let seen = 0;
      const kept = components.filter((part) => part.type !== ComponentType.Container || seen++ < keep);
      if (kept.length === components.length) {
        return { ok: true, messageId, retryable: false, error: null };
      }

      await this.rest.patch(route, { body: componentEdit(kept) });

      return { ok: true, messageId, retryable: false, error: null };
    } catch (err) {
      return this.toResult(err);
    }
  }

  async replaceEmbed(
    channelId: string,
    messageId: string,
    index: number,
    embed: ContainerBuilder,
  ): Promise<DeliveryResult> {
    try {
      const route = Routes.channelMessage(channelId, messageId);
      const components = existingComponents(await this.rest.get(route) as APIMessage);
      // Текст уведомления и кнопки не входят в нумерацию карточек.
      let seen = 0;
      const target = components.findIndex((part) => part.type === ComponentType.Container && seen++ === index);
      if (target >= 0) components[target] = embed.toJSON();
      else components.push(embed.toJSON());
      await this.rest.patch(route, { body: componentEdit(components) });
      return { ok: true, messageId, retryable: false, error: null };
    } catch (err) {
      return this.toResult(err);
    }
  }

  async rewrite(channelId: string, messageId: string, embeds: ContainerBuilder[], content: string): Promise<DeliveryResult> {
    try {
      const response = (await this.rest.patch(Routes.channelMessage(channelId, messageId), {
        body: componentEdit(cardComponents(embeds, content)),
      })) as { id: string };
      return { ok: true, messageId: response.id, retryable: false, error: null };
    } catch (err) {
      return this.toResult(err);
    }
  }

  async remove(channelId: string, messageId: string): Promise<DeliveryResult> {
    try {
      await this.rest.delete(Routes.channelMessage(channelId, messageId));
      return { ok: true, messageId, retryable: false, error: null };
    } catch (err) {
      return this.toResult(err);
    }
  }

  async readForumThread(threadId: string): Promise<ForumThreadRead> {
    try {
      const thread = (await this.rest.get(Routes.channel(threadId))) as {
        type: number;
        parent_id?: string | null;
        applied_tags?: string[];
        thread_metadata?: { archived?: boolean };
      };
      if (!THREAD_TYPES.has(thread.type) || !thread.parent_id) return { ok: true, thread: null };

      const available = await this.availableForumTags(thread.parent_id);
      if (!available) return { ok: true, thread: null };

      return {
        ok: true,
        thread: {
          appliedTags: thread.applied_tags ?? [],
          availableTags: available,
          archived: Boolean(thread.thread_metadata?.archived),
        },
      };
    } catch (err) {
      const result = this.toResult(err);
      return { ok: false, retryable: result.retryable, error: result.error };
    }
  }

  // Теги ветки.
  async setThreadTags(threadId: string, tagIds: string[], state: { archived: boolean }): Promise<DeliveryResult> {
    try {
      await this.rest.patch(Routes.channel(threadId), {
        body: { applied_tags: tagIds, ...(state.archived ? { archived: false } : {}) },
      });
      if (state.archived) await this.rest.patch(Routes.channel(threadId), { body: { archived: true } });
      return { ok: true, messageId: null, retryable: false, error: null };
    } catch (err) {
      return this.toResult(err);
    }
  }

  private async availableForumTags(forumId: string): Promise<{ id: string; name: string }[] | null> {
    const cached = this.forumTags.get(forumId);
    if (cached && Date.now() - cached.at < FORUM_TAGS_TTL_MS) return cached.tags;

    const forum = (await this.rest.get(Routes.channel(forumId))) as {
      type: number;
      available_tags?: { id: string; name: string }[];
    };
    const tags = FORUM_TYPES.has(forum.type) ? (forum.available_tags ?? []).map((tag) => ({ id: tag.id, name: tag.name })) : null;
    this.forumTags.set(forumId, { at: Date.now(), tags });
    return tags;
  }

  private toResult(err: unknown): DeliveryResult {
    const e = err as DiscordErrorLike;
    const code = e?.code;
    const status = e?.status ?? 0;

    if (
      code === UNKNOWN_MESSAGE ||
      code === UNKNOWN_CHANNEL ||
      code === MISSING_ACCESS ||
      code === MISSING_PERMISSIONS
    ) {
      return { ok: false, messageId: null, retryable: false, error: `discord:${code}` };
    }

    const retryable = status === 429 || status >= 500 || status === 0;
    return {
      ok: false,
      messageId: null,
      retryable,
      error: e?.message ?? String(err),
    };
  }
}
