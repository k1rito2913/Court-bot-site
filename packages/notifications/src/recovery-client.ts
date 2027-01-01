import { REST } from "@discordjs/rest";
import { Routes } from "discord.js";
import type { DeliveryResult } from "./delivery";
import { restoreComponents } from "./message-components";

export type ProbeState = "ok" | "missing_message" | "missing_channel" | "no_access" | "unknown";

export function classifyProbeError(err: unknown): ProbeState {
  const code = (err as { code?: number } | null)?.code;
  if (code === 10008) return "missing_message";
  if (code === 10003) return "missing_channel";
  if (code === 50001 || code === 50013) return "no_access";
  return "unknown";
}

// Без nonce, иначе Discord вернёт удалённое сообщение.
export function restorableBody(body: unknown): Record<string, unknown> {
  const source = body && typeof body === "object" ? { ...(body as Record<string, unknown>) } : {};
  delete source.nonce;
  delete source.enforce_nonce;
  if (Array.isArray(source.embeds) && source.embeds.length) {
    const restored = restoreComponents(source);
    delete source.content;
    delete source.embeds;
    return { ...source, ...restored };
  }
  return source;
}

// Восстановление в Discord.
export class DiscordRecoveryClient {
  private readonly rest: REST;

  constructor(token: string) {
    this.rest = new REST({ version: "10", timeout: 10_000 }).setToken(token);
  }

  async probe(
    channelId: string,
    messageId: string | null,
  ): Promise<{ state: ProbeState; error: string | null }> {
    try {
      if (messageId) await this.rest.get(Routes.channelMessage(channelId, messageId));
      else await this.rest.get(Routes.channel(channelId));
      return { state: "ok", error: null };
    } catch (err) {
      return {
        state: classifyProbeError(err),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async postMessage(channelId: string, body: unknown): Promise<DeliveryResult> {
    try {
      const response = (await this.rest.post(Routes.channelMessages(channelId), {
        body: restorableBody(body),
      })) as { id: string };
      return { ok: true, messageId: response.id, retryable: false, error: null };
    } catch (err) {
      return failure(err);
    }
  }

  async startThread(forumId: string, body: unknown): Promise<DeliveryResult> {
    const source = restorableBody(body);
    const message = restorableBody(source.message);
    const name = typeof source.name === "string" && source.name ? source.name : "Восстановлено";

    try {
      const response = (await this.rest.post(Routes.threads(forumId), {
        body: { name: name.slice(0, 100), message },
      })) as { id: string };
      return { ok: true, messageId: response.id, threadId: response.id, retryable: false, error: null };
    } catch (err) {
      return failure(err);
    }
  }
}

function failure(err: unknown): DeliveryResult {
  const code = (err as { code?: number } | null)?.code;
  const status = (err as { status?: number } | null)?.status ?? 0;
  if (typeof code === "number" && [10003, 10008, 50001, 50013].includes(code)) {
    return { ok: false, messageId: null, retryable: false, error: `discord:${code}` };
  }
  return {
    ok: false,
    messageId: null,
    retryable: status === 429 || status >= 500 || status === 0,
    error: err instanceof Error ? err.message : String(err),
  };
}
