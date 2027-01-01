import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { RenderKind } from "./token";

// Отправка листов в Discord.
const INTERVAL = Math.max(1000, Number(process.env.FEED_INTERVAL_MS) || 1500);
const MAX_BYTES = Math.max(1_000_000, Number(process.env.FEED_MAX_BYTES) || 8 * 1024 * 1024);
const MAX_FILES = 10;
const MAX_ATTEMPTS = 5;
const DISCORD_API = (process.env.DISCORD_API_BASE || "https://discord.com/api/v10").replace(/\/+$/, "");

export type FeedSettings = { enabled: boolean; channelId: string | null };

export async function feedSettings(): Promise<FeedSettings> {
  const rows = await prisma.$queryRaw<{ value: { enabled?: boolean; channelId?: string | null } }[]>`
    SELECT "value" FROM "admin"."app_settings" WHERE "key" = 'document_feed'`;
  const value = rows[0]?.value ?? {};
  return { enabled: Boolean(value.enabled), channelId: value.channelId || null };
}

export async function enqueueFeed(input: {
  kind: RenderKind;
  entityId: string;
  version: number;
  shortCode: string;
  imageIds: string[];
  userName: string;
  userDiscordId: string | null;
}) {
  const settings = await feedSettings().catch(() => null);
  if (!settings?.enabled || !settings.channelId || !input.imageIds.length) return;
  await prisma.$executeRaw`
    INSERT INTO "site"."RenderFeed" ("id", "entityType", "entityId", "version", "shortCode", "userName", "userDiscordId", "imageIds")
    VALUES (${randomUUID()}, ${input.kind}, ${input.entityId}, ${input.version}, ${input.shortCode}, ${input.userName}, ${input.userDiscordId}, ${input.imageIds})`;
}

type FeedRow = {
  id: string;
  entityType: RenderKind;
  entityId: string;
  version: number;
  shortCode: string;
  userName: string;
  userDiscordId: string | null;
  imageIds: string[];
  attempts: number;
};

const state: { started: boolean; busy: boolean; nextAllowedAt: number } = ((globalThis as Record<string, unknown>).__courtRenderFeed ??= {
  started: false,
  busy: false,
  nextAllowedAt: 0,
}) as { started: boolean; busy: boolean; nextAllowedAt: number };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function startFeedSender() {
  if (state.started) return;
  state.started = true;
  void prisma.$executeRaw`UPDATE "site"."RenderFeed" SET "status" = 'PENDING' WHERE "status" = 'SENDING'`.catch(() => undefined);
  setInterval(() => void tick(), 1000).unref();
}

async function tick() {
  if (state.busy) return;
  state.busy = true;
  try {
    for (let i = 0; i < 20; i += 1) {
      const row = await claim();
      if (!row) break;
      await deliver(row);
    }
  } catch (error) {
    console.error("[site] Очередь отправки в Discord:", error instanceof Error ? error.message : error);
  } finally {
    state.busy = false;
  }
}

async function claim(): Promise<FeedRow | null> {
  const rows = await prisma.$queryRaw<FeedRow[]>`
    UPDATE "site"."RenderFeed" SET "status" = 'SENDING'
     WHERE "id" = (
       SELECT "id" FROM "site"."RenderFeed"
        WHERE "status" = 'PENDING' AND "nextAttemptAt" <= NOW()
        ORDER BY "createdAt" LIMIT 1
        FOR UPDATE SKIP LOCKED)
    RETURNING "id", "entityType", "entityId", "version", "shortCode", "userName", "userDiscordId", "imageIds", "attempts"`;
  return rows[0] ?? null;
}

async function finish(id: string, status: "SENT" | "FAILED" | "SKIPPED", error: string | null) {
  await prisma.$executeRaw`
    UPDATE "site"."RenderFeed" SET "status" = ${status}, "lastError" = ${error}, "sentAt" = ${status === "SENT" ? new Date() : null}
     WHERE "id" = ${id}`;
  await pruneImages(id);
}

async function pruneImages(feedId: string) {
  await prisma.$executeRaw`
    DELETE FROM "site"."RenderedImage" i
     USING "site"."RenderFeed" f
     WHERE f."id" = ${feedId}
       AND i."id" = ANY(f."imageIds")
       AND i."version" < (SELECT MAX(x."version") FROM "site"."RenderedImage" x WHERE x."entityType" = i."entityType" AND x."entityId" = i."entityId")
       AND NOT EXISTS (
         SELECT 1 FROM "site"."RenderFeed" o
          WHERE o."status" IN ('PENDING', 'SENDING') AND i."id" = ANY(o."imageIds"))`.catch(() => undefined);
}

function siteUrl() {
  return (process.env.SITE_PUBLIC_URL || "").replace(/\/+$/, "");
}

async function deliver(row: FeedRow) {
  const settings = await feedSettings().catch(() => null);
  if (!settings?.enabled || !settings.channelId) return finish(row.id, "SKIPPED", "Отправка выключена");
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) return finish(row.id, "FAILED", "Не задан DISCORD_BOT_TOKEN");

  const pages = await prisma.$queryRaw<{ id: string; page: number; bytes: Buffer }[]>`
    SELECT "id", "page", "bytes" FROM "site"."RenderedImage" WHERE "id" = ANY(${row.imageIds}) ORDER BY "page"`;
  if (!pages.length) return finish(row.id, "SKIPPED", "Листы этой версии уже удалены");

  const chunks: (typeof pages)[] = [];
  let current: typeof pages = [];
  let size = 0;
  for (const page of pages) {
    if (current.length && (current.length >= MAX_FILES || size + page.bytes.length > MAX_BYTES)) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(page);
    size += page.bytes.length;
  }
  if (current.length) chunks.push(current);

  const act = siteUrl() && row.entityType === "document"
    ? (await prisma.$queryRaw<{ seq: number }[]>`SELECT "seq" FROM "site"."Document" WHERE "id" = ${row.entityId}`)[0]
    : undefined;
  const link = siteUrl()
    ? row.entityType === "document"
      ? `${siteUrl()}/docflow/act/${act?.seq ?? row.entityId}`
      : `${siteUrl()}/warrants/${row.entityId}`
    : undefined;
  const user = await userField(row);

  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index]!;
    const first = chunk[0]!.page;
    const last = chunk[chunk.length - 1]!.page;
    const embeds = chunk.map((page, i) => ({
      ...(link ? { url: link } : {}),
      color: 0x2563eb,
      image: { url: `attachment://${page.id}.jpeg` },
      ...(i === 0
        ? {
            fields: [
              { name: "ID документа", value: row.shortCode, inline: true },
              { name: "user", value: user, inline: true },
            ],
            ...(pages.length > 1 ? { footer: { text: `Листы ${first}–${last} из ${pages.length}` } } : {}),
          }
        : {}),
    }));

    const outcome = await sendMessage(token, settings.channelId, embeds, chunk);
    if (outcome.ok) continue;
    if (outcome.retry && row.attempts + 1 < MAX_ATTEMPTS) {
      const delay = Math.min(10 * 60_000, 5_000 * 3 ** row.attempts);
      await prisma.$executeRaw`
        UPDATE "site"."RenderFeed"
           SET "status" = 'PENDING', "attempts" = "attempts" + 1, "lastError" = ${outcome.error},
               "nextAttemptAt" = ${new Date(Date.now() + delay)}
         WHERE "id" = ${row.id}`;
      return;
    }
    return finish(row.id, "FAILED", outcome.error);
  }
  return finish(row.id, "SENT", null);
}

const DISCORD_ID = /^\d{17,20}$/;

async function userField(row: Pick<FeedRow, "userName" | "userDiscordId">): Promise<string> {
  const discordId = row.userDiscordId && DISCORD_ID.test(row.userDiscordId) ? row.userDiscordId : null;
  const found = discordId
    ? await prisma.$queryRaw<{ username: string }[]>`
        SELECT "username" FROM "users"."users" WHERE "discord_user_id" = ${discordId} AND NOT "is_local_only"`.catch(() => [])
    : [];
  const username = found[0]?.username?.trim() || null;
  const name = row.userName?.trim() || null;

  const lines = [
    ...(username && username !== name ? [`Discord: \`${username.replace(/`/g, "")}\``] : []),
    ...(discordId ? [`ID: \`${discordId}\``] : []),
  ];
  return lines.length ? lines.join("\n").slice(0, 1024) : "—";
}

async function sendMessage(
  token: string,
  channelId: string,
  embeds: unknown[],
  files: { id: string; bytes: Buffer }[],
): Promise<{ ok: true } | { ok: false; retry: boolean; error: string }> {
  for (let rateLimited = 0; rateLimited < 6; rateLimited += 1) {
    const wait = state.nextAllowedAt - Date.now();
    if (wait > 0) await sleep(wait);

    const form = new FormData();
    form.set("payload_json", JSON.stringify({ embeds, allowed_mentions: { parse: [] } }));
    files.forEach((file, i) => form.set(`files[${i}]`, new Blob([new Uint8Array(file.bytes)], { type: "image/jpeg" }), `${file.id}.jpeg`));

    let response: Response;
    try {
      response = await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bot ${token}` },
        body: form,
      });
    } catch (error) {
      state.nextAllowedAt = Date.now() + INTERVAL;
      return { ok: false, retry: true, error: error instanceof Error ? error.message : "Сеть недоступна" };
    }

    const remaining = Number(response.headers.get("x-ratelimit-remaining"));
    const resetAfter = Number(response.headers.get("x-ratelimit-reset-after"));
    state.nextAllowedAt = Date.now() + Math.max(INTERVAL, remaining === 0 && Number.isFinite(resetAfter) ? resetAfter * 1000 : 0);

    if (response.ok) return { ok: true };
    const body = (await response.json().catch(() => ({}))) as { message?: string; retry_after?: number; code?: number };
    if (response.status === 429) {
      state.nextAllowedAt = Date.now() + Math.ceil((body.retry_after ?? 2) * 1000) + 250;
      continue;
    }
    const error = `Discord ${response.status}${body.code ? ` (${body.code})` : ""}: ${body.message ?? response.statusText}`;
    return { ok: false, retry: response.status >= 500, error };
  }
  return { ok: false, retry: true, error: "Discord ограничил частоту отправки" };
}
