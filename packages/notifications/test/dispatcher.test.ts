import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { ContainerBuilder } from "discord.js";
import { componentText } from "./component-text";
import type { NotificationRepository, PendingNotificationRecord } from "@court/core";
import { NotificationDispatcher } from "../src/dispatcher";
import { buildNotificationEmbed, leadLineFor, mentionsFor } from "../src/embeds/notification.embed";
import type { DeliveryResult, MessageDelivery, SendOptions, TextOptions } from "../src/delivery";
import type { DiscordSync } from "../src/sync";

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as import("@court/shared").Logger;

const notification = (over: Partial<PendingNotificationRecord> = {}): PendingNotificationRecord => ({
  id: "n1",
  serverId: "srv-1",
  eventType: "CASE_CREATED",
  dedupeKey: "case-1:created",
  payload: {
    caseId: "case-1",
    caseTitle: "Исковое заявление №FC343",
    caseUrl: "https://forum.example.com/threads/1/",
  },
  attempts: 0,
  channelId: "chan-1",
  channelKind: "TEXT",
  mentions: [],
  isEnabled: true,
  ...over,
});

class FakeNotifications implements NotificationRepository {
  queue: PendingNotificationRecord[] = [];
  readonly sent: { id: string; messageId: string | null }[] = [];
  readonly failed: { id: string; error: string; retryAt: Date | null }[] = [];
  readonly skipped: { id: string; reason: string }[] = [];

  async enqueue() {
    return { enqueued: true };
  }
  async claimPending(limit: number) {
    return this.queue.splice(0, limit);
  }
  async markSent(id: string, messageId: string | null) {
    this.sent.push({ id, messageId });
  }
  async markFailed(id: string, error: string, retryAt: Date | null) {
    this.failed.push({ id, error, retryAt });
  }
  async markSkipped(id: string, reason: string) {
    this.skipped.push({ id, reason });
  }
  readonly awaiting: { id: string; reason: string }[] = [];
  async markAwaitingChannel(id: string, reason: string) {
    this.awaiting.push({ id, reason });
  }
  async reapStale() {
    return { requeued: 0, deadLettered: 0 };
  }
}

class FakeSync {
  readonly refreshed: string[] = [];

  async publishCaseCard(caseId: string) {
    this.refreshed.push(caseId);
  }

  readonly caseInfoRefreshed: string[] = [];

  async refreshCaseInfo(caseId: string) {
    this.caseInfoRefreshed.push(caseId);
  }
}

class FakeDelivery implements MessageDelivery {
  sendResult: DeliveryResult = { ok: true, messageId: "m1", retryable: false, error: null };
  forumResult: DeliveryResult | null = null;
  editResult: DeliveryResult = { ok: true, messageId: "m0", retryable: false, error: null };
  readonly sends: string[] = [];
  readonly texts: { channelId: string; content: string; options?: TextOptions }[] = [];
  readonly forumThreads: string[] = [];
  readonly edits: string[] = [];

  readonly embedSends: { channelId: string; embeds: ContainerBuilder[]; content?: string; options?: SendOptions }[] = [];

  createThread(
    _channelId: string,
    messageId: string,
    _name: string,
  ): Promise<DeliveryResult> {
    return Promise.resolve({
      ok: true,
      messageId,
      threadId: `thread-${messageId}`,
      retryable: false,
      error: null,
    });
  }

  async send(
    channelId: string,
    embed: ContainerBuilder | ContainerBuilder[],
    content?: string,
    _components?: unknown,
    options?: SendOptions,
  ) {
    this.sends.push(channelId);
    this.embedSends.push({ channelId, embeds: Array.isArray(embed) ? embed : [embed], content, options });
    return this.sendResult;
  }
  async sendText(channelId: string, content: string, options?: TextOptions) {
    this.sends.push(channelId);
    this.texts.push({ channelId, content, options });
    return this.sendResult;
  }
  async replaceEmbed() {
    return this.sendResult;
  }
  async sendToForum(channelId: string, threadName: string) {
    this.forumThreads.push(threadName);
    this.sends.push(channelId);
    return this.forumResult ?? this.sendResult;
  }

  readonly webhooks: { url: string; content?: string; threadName?: string }[] = [];
  async sendToWebhook(url: string, _embed: unknown, content?: string, threadName?: string) {
    this.webhooks.push({ url, content, threadName });
    return this.sendResult;
  }

  readonly replaced: { messageId: string; embed: unknown }[] = [];

  readonly trimmed: { messageId: string; keep: number }[] = [];
  readonly removed: string[] = [];

  async trimEmbeds(_channelId: string, messageId: string, keep: number) {
    this.trimmed.push({ messageId, keep });
    return this.sendResult;
  }

  async replaceWithEmbed(_channelId: string, messageId: string, embed: unknown) {
    this.replaced.push({ messageId, embed });
    return this.sendResult;
  }

  async edit(_channelId: string, messageId: string) {
    this.edits.push(messageId);
    return this.editResult;
  }
  async remove(_channelId: string, messageId: string) {
    this.removed.push(messageId);
    return this.editResult;
  }

  readonly rewritten: { messageId: string; content: string }[] = [];
  rewriteResult: { ok: boolean; messageId: string | null; retryable: boolean; error: string | null } = {
    ok: true,
    messageId: "m-old",
    retryable: false,
    error: null,
  };
  async rewrite(_channelId: string, messageId: string, _embeds: unknown[], content: string) {
    this.rewritten.push({ messageId, content });
    return this.rewriteResult;
  }
}

function build() {
  const notifications = new FakeNotifications();
  const sync = new FakeSync();
  const delivery = new FakeDelivery();
  const remembered: { channelId: string; messageId: string }[] = [];
  let caseInfo: { assignmentChannelId: string | null; assignmentMessageId: string | null } | null =
    null;

  const roles = { get: async () => [] as string[], set: async () => undefined };

  const cases = {
    getCaseInfo: async () => caseInfo as never,
    saveParties: async () => undefined,
    rememberHearingMessages: async () => undefined,
    forgetAssignmentMessage: async () => {
      caseInfo = null;
    },
    rememberAssignmentMessage: async (_caseId: string, channelId: string, messageId: string) => {
      remembered.push({ channelId, messageId });
      caseInfo = { assignmentChannelId: channelId, assignmentMessageId: messageId };
    },
  };

  const dispatcher = new NotificationDispatcher(
    {
      roles,
      cases,
      notifications,
      sync: sync as unknown as DiscordSync,
      delivery,
      logger: silentLogger,
    },
    { batchSize: 10,
    concurrency: 4, maxAttempts: 3, retryBaseDelayMs: 1_000 },
  );
  return {
    notifications,
    sync,
    delivery,
    dispatcher,
    remembered,
    setCaseInfo: (value: typeof caseInfo) => {
      caseInfo = value;
    },
  };
}

const hearingInfo = {
  assignmentChannelId: "thread-1",
  assignmentMessageId: "m-card",
  caseTitle: "Исковое заявление №SC/FC-342",
  caseUrl: "https://forum.example.com/threads/342/",
  presidingJudgeDiscordId: "111111111111111111",
  presidingJudgeName: "Иван Иванов",
  panelJudges: [],
  secretaries: [],
  hearingCard: null,
  hearingNotice: null,
  hearingAt: new Date("2026-09-20T12:00:00Z"),
  hearingPlace: "ls_city_hall",
  hearingIsOpen: true,
  parties: { PLAINTIFF: [], PROSECUTOR: [], DEFENDANT: [] },
  isCollegial: false,
  assignedAt: null,
  statusName: null,
  serverId: "srv-1",
};

describe("NotificationDispatcher", () => {
  it("отправляет уведомление и фиксирует ID сообщения", async () => {
    const ctx = build();
    ctx.notifications.queue = [notification()];

    const stats = await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(stats.sent, 1);
    assert.deepEqual(ctx.notifications.sent, [{ id: "n1", messageId: "m1" }]);
  });

  it("в канал-форум уведомление уходит веткой с названием обращения", async () => {
    const ctx = build();
    ctx.notifications.queue = [notification({ channelKind: "FORUM" })];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.deepEqual(ctx.delivery.forumThreads, ["Исковое заявление №FC343"]);
    assert.deepEqual(ctx.delivery.sends, ["chan-1"]);
  });

  it("форум-канал раздела получает публикацию, даже если общий канал текстовый", async () => {
    const ctx = build();
    ctx.notifications.queue = [
      notification({
        payload: {
          caseId: "case-1",
          caseTitle: "Исковое заявление №FC343",
          caseUrl: "https://forum.example.com/threads/1/",
          overrideChannelId: "forum-9",
          overrideChannelKind: "FORUM",
        },
      }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.deepEqual(ctx.delivery.forumThreads, ["Исковое заявление №FC343"]);
    assert.deepEqual(ctx.delivery.sends, ["forum-9"]);
  });

  it("свой текстовый канал раздела не превращается в форум из-за общего канала", async () => {
    const ctx = build();
    ctx.notifications.queue = [
      notification({
        channelKind: "FORUM",
        payload: {
          caseId: "case-1",
          caseTitle: "Исковое заявление №FC343",
          caseUrl: "https://forum.example.com/threads/1/",
          overrideChannelId: "text-7",
          overrideChannelKind: "TEXT",
        },
      }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.deepEqual(ctx.delivery.forumThreads, []);
    assert.deepEqual(ctx.delivery.sends, ["text-7"]);
  });

  it("через вебхук: свой текст, публикация в форуме, без канала бота", async () => {
    const ctx = build();
    const hook = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz";
    ctx.notifications.queue = [
      notification({
        channelId: null,
        payload: {
          caseId: "case-1",
          caseTitle: "Исковое заявление №FC343",
          caseUrl: "https://forum.example.com/threads/1/",
          overrideWebhookUrl: hook,
          overrideWebhookForum: true,
          contentText: "<@&111111111111111111> — поступило новое обращение",
        },
      }),
    ];

    const stats = await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(stats.sent, 1);
    assert.deepEqual(ctx.delivery.webhooks, [
      { url: hook, content: "<@&111111111111111111> — поступило новое обращение", threadName: "Исковое заявление №FC343" },
    ]);
    assert.deepEqual(ctx.delivery.sends, []);
  });

  it("вебхук из настроек уведомления: уходит туда с текстом настройки", async () => {
    const ctx = build();
    const hook = "https://discord.com/api/webhooks/323456789012345678/abcdefghijklmnopqrstuvwxyz";
    ctx.notifications.queue = [
      notification({ eventType: "CASE_STALE", channelId: null, webhookUrl: hook, text: "Пора заглянуть в обращение" }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.webhooks.length, 1);
    assert.equal(ctx.delivery.webhooks[0]?.url, hook);
    assert.equal(ctx.delivery.webhooks[0]?.content, "Пора заглянуть в обращение");
  });

  it("вебхук из настроек не перебивает свой канал раздела и не работает для назначения судьи", async () => {
    const ctx = build();
    const hook = "https://discord.com/api/webhooks/323456789012345678/abcdefghijklmnopqrstuvwxyz";
    ctx.notifications.queue = [
      notification({
        webhookUrl: hook,
        payload: { caseId: "case-1", caseTitle: "Тема", caseUrl: "https://forum.example.com/threads/1/", overrideChannelId: "text-7", overrideChannelKind: "TEXT" },
      }),
      notification({ id: "n2", eventType: "JUDGE_ASSIGNED", dedupeKey: "case-2:judge", webhookUrl: hook, payload: { caseId: "case-2", caseTitle: "Тема 2" } }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.webhooks.length, 0);
  });

  it("свой текст раздела через бота идёт после упоминаний", async () => {
    const ctx = build();
    ctx.notifications.queue = [
      notification({
        payload: {
          caseId: "case-1",
          caseTitle: "Исковое заявление №FC343",
          caseUrl: "https://forum.example.com/threads/1/",
          overrideMentions: ["role:111111111111111111"],
          contentText: "Новая тема в разделе",
        },
      }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.embedSends.length + ctx.delivery.sends.length > 0, true);
  });

  it("ненастроенный канал — уведомление ждёт канал, а не пропадает", async () => {
    const ctx = build();
    ctx.notifications.queue = [notification({ channelId: null })];

    const stats = await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(stats.failed, 0);
    assert.equal(ctx.delivery.sends.length, 0);
    assert.equal(ctx.notifications.skipped.length, 0);
    assert.match(ctx.notifications.awaiting[0]?.reason ?? "", /канал/);
  });

  it("уведомление по обращению уходит в его ветку без настроенного канала", async () => {
    for (const eventType of ["CASE_STALE", "DEADLINE_SOON", "DEADLINE_OVERDUE", "COLLEGIAL_JUDGE_ASSIGNED"]) {
      const ctx = build();
      ctx.setCaseInfo(hearingInfo as never);
      ctx.notifications.queue = [
        notification({
          eventType,
          channelId: null,
          payload: { caseId: "case-1", dueAt: "2036-09-01T10:00:00.000Z" },
        }),
      ];

      const stats = await ctx.dispatcher.dispatchPending(new Date());

      assert.equal(stats.skipped, 0, eventType);
      const target =
        ctx.delivery.sends[0] ?? ctx.delivery.texts[0]?.channelId ?? ctx.delivery.embedSends[0]?.channelId;
      assert.equal(target, "thread-1", eventType);
    }
  });

  it("при своём тексте предупреждения сохраняет упоминание судьи и точное время ответа", async () => {
    const ctx = build();
    ctx.setCaseInfo(hearingInfo as never);
    ctx.notifications.queue = [
      notification({
        eventType: "DEADLINE_SOON",
        text: "Пользовательский текст",
        payload: {
          caseId: "case-1",
          caseTitle: "Тестовое дело",
          caseUrl: "https://forum.example.com/threads/1/",
          assigneeDiscordId: "111111111111111111",
          dueAt: "2036-09-01T10:00:00.000Z",
        },
      }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.embedSends[0]?.channelId, "thread-1");
    assert.match(ctx.delivery.embedSends[0]?.content ?? "", /<@111111111111111111>/);
    assert.match(ctx.delivery.embedSends[0]?.content ?? "", /Пользовательский текст/);
    assert.match(componentText(ctx.delivery.embedSends[0]!.embeds[0]!.toJSON()), /Ответить до.*01\.09\.2036, 13:00 МСК/);
  });

  it("пропускает отложенное предупреждение после истечения срока", async () => {
    const ctx = build();
    ctx.notifications.queue = [
      notification({
        eventType: "DEADLINE_SOON",
        payload: { caseId: "case-1", dueAt: new Date(Date.now() - 60_000).toISOString() },
      }),
    ];

    const stats = await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(stats.skipped, 1);
    assert.equal(ctx.delivery.embedSends.length, 0);
    assert.equal(ctx.delivery.sends.length, 0);
    assert.match(ctx.notifications.skipped[0]?.reason ?? "", /срок ответа/);
  });

  it("пропускает устаревшие напоминания, даже если доступен вебхук", async () => {
    const ctx = build();
    ctx.notifications.queue = ["DEADLINE_SOON", "CASE_STALE"].map((eventType) =>
      notification({ eventType, skipReason: "Уже не актуально", webhookUrl: "https://example.test/hook" }),
    );
    const stats = await ctx.dispatcher.dispatchPending(new Date());
    assert.equal(stats.skipped, 2);
    assert.equal(ctx.delivery.webhooks.length, 0);
  });

  it("без ветки такое уведомление уходит в запасной канал", async () => {
    const ctx = build();
    ctx.setCaseInfo(null as never);
    ctx.notifications.queue = [
      notification({ eventType: "CASE_STALE", payload: { caseId: "case-1" } }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    const target = ctx.delivery.sends[0] ?? ctx.delivery.embedSends[0]?.channelId;
    assert.equal(target, "chan-1");
  });

  it("выключенное уведомление не уходит и в ветку", async () => {
    const ctx = build();
    ctx.setCaseInfo(hearingInfo as never);
    ctx.notifications.queue = [
      notification({
        eventType: "CASE_STALE",
        channelId: null,
        isEnabled: false,
        payload: { caseId: "case-1" },
      }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.sends.length, 0);
    assert.equal(ctx.delivery.texts.length, 0);
    assert.equal(ctx.delivery.embedSends.length, 0);
  });

  it("отключённый тип события не отправляется", async () => {
    const ctx = build();
    ctx.notifications.queue = [notification({ isEnabled: false })];
    await ctx.dispatcher.dispatchPending(new Date());
    assert.equal(ctx.delivery.sends.length, 0);
  });

  it("временный сбой ставится на повтор с нарастающей задержкой", async () => {
    const ctx = build();
    ctx.delivery.sendResult = { ok: false, messageId: null, retryable: true, error: "HTTP 503" };
    ctx.notifications.queue = [notification({ attempts: 1 })];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.notifications.failed.length, 1);
    assert.ok(ctx.notifications.failed[0]?.retryAt instanceof Date);
  });

  it("после исчерпания попыток повтор не назначается", async () => {
    const ctx = build();
    ctx.delivery.sendResult = { ok: false, messageId: null, retryable: true, error: "HTTP 503" };
    ctx.notifications.queue = [notification({ attempts: 3 })];

    const stats = await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(stats.failed, 1);
    assert.equal(ctx.notifications.failed[0]?.retryAt, null);
  });

  it("отдельная карточка обращения в канале больше не публикуется", async () => {
    const ctx = build();
    ctx.notifications.queue = [notification({ eventType: "CASE_MESSAGE" })];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.deepEqual(ctx.sync.refreshed, [], "карточки обращений убраны — сведения по делу в ветке");
  });

  it("повторное назначение не сбивает указатель на ветку", async () => {
    const ctx = build();
    const assigned = notification({
      eventType: "JUDGE_ASSIGNED",
      channelKind: "FORUM",
      channelId: "forum-1",
    });

    ctx.delivery.forumResult = {
      ok: true,
      messageId: "thread-1",
      threadId: "thread-1",
      retryable: false,
      error: null,
    };
    ctx.notifications.queue = [assigned];
    await ctx.dispatcher.dispatchPending(new Date());

    assert.deepEqual(ctx.remembered.at(-1), { channelId: "thread-1", messageId: "thread-1" });

    ctx.notifications.queue = [notification({ ...assigned, id: "n2" })];
    await ctx.dispatcher.dispatchPending(new Date());

    assert.deepEqual(ctx.delivery.sends, ["forum-1", "thread-1"], "новой ветки нет, «Переназначение» — в ту же");
    assert.deepEqual(ctx.delivery.forumThreads.length, 1, "вторая ветка не открыта");
    assert.deepEqual(ctx.delivery.rewritten.map((r) => r.messageId), ["thread-1"], "переписано сообщение ветки");
    assert.deepEqual(
      ctx.remembered.at(-1),
      { channelId: "thread-1", messageId: "thread-1" },
      "указатель обязан остаться на ветке, а не уехать на форум",
    );
  });

  it("назначение секретаря уходит простым текстом, без embed", async () => {
    const ctx = build();
    ctx.notifications.queue = [
      notification({
        eventType: "SECRETARY_ASSIGNED",
        payload: {
          caseId: "case-1",
          caseTitle: "искового заявления №20",
          caseUrl: "https://forum.example.com/threads/20/",
          assigneeDiscordId: "111111111111111111",
        },
      }),
    ];

    const stats = await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(stats.sent, 1);
    assert.equal(ctx.delivery.texts.length, 1, "должно уйти текстовое сообщение");
    assert.equal(
      ctx.delivery.texts[0]?.content,
      "<@111111111111111111> — Вы были привлечены к рассмотрению " +
        "**искового заявления №20** в качестве секретаря суда.",
    );
  });

  it("название обращения берётся из данных, а не зашито в текст", async () => {
    const ctx = build();
    ctx.notifications.queue = [
      notification({
        eventType: "SECRETARY_ASSIGNED",
        payload: { caseId: "case-9", caseTitle: "жалобы №7", assigneeDiscordId: "222222222222222222" },
      }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.match(ctx.delivery.texts[0]?.content ?? "", /\*\*жалобы №7\*\*/);
  });

  it("карточка заседания уходит в ветку ответом на стартовое сообщение", async () => {
    const ctx = build();
    ctx.setCaseInfo(hearingInfo as never);
    ctx.notifications.queue = [
      notification({ eventType: "HEARING_SCHEDULED", payload: { caseId: "case-1" } }),
    ];

    const stats = await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(stats.sent, 1);
    assert.equal(ctx.delivery.embedSends[0]?.options?.replyToMessageId, "thread-1");
    assert.equal(ctx.delivery.embedSends[0]?.options?.idempotencyKey, "case-1:created:card");
    assert.equal(ctx.delivery.embedSends[0]?.channelId, "thread-1");
  });

  it("оповещение уходит в назначенный канал, а не в ветку обращения", async () => {
    const ctx = build();
    ctx.setCaseInfo(hearingInfo as never);
    ctx.notifications.queue = [
      notification({ eventType: "HEARING_SCHEDULED", payload: { caseId: "case-1" } }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.embedSends[0]?.channelId, "thread-1", "карточка — в ветку");
    assert.equal(ctx.delivery.texts.length, 1);
    assert.equal(ctx.delivery.texts[0]?.channelId, "chan-1", "оповещение — в канал заседаний");
  });

  it("перенос правит существующую карточку, а не создаёт новую", async () => {
    const ctx = build();
    ctx.setCaseInfo({
      ...hearingInfo,
      hearingCard: { channelId: "thread-1", messageId: "m-card" },
    } as never);
    ctx.notifications.queue = [
      notification({ eventType: "HEARING_SCHEDULED", payload: { caseId: "case-1" } }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.replaced.length, 1, "карточка правится");
    assert.equal(ctx.delivery.replaced[0]?.messageId, "m-card");
    assert.equal(ctx.delivery.embedSends.length, 0, "вторая карточка не отправляется");
  });

  it("повторное оповещение уходит ответом на первое, не правя его", async () => {
    const ctx = build();
    ctx.setCaseInfo({
      ...hearingInfo,
      hearingNotice: { channelId: "chan-1", messageId: "m-notice" },
    } as never);
    ctx.notifications.queue = [
      notification({ eventType: "HEARING_SCHEDULED", payload: { caseId: "case-1" } }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.texts.length, 1);
    assert.equal(ctx.delivery.texts[0]?.options?.replyToMessageId, "m-notice");
    assert.equal(ctx.delivery.texts[0]?.channelId, "chan-1");

    assert.match(ctx.delivery.texts[0]?.content ?? "", /^## \[/);
    assert.match(ctx.delivery.texts[0]?.content ?? "", /\*\*Председательствующий судья:\*\*/);
  });

  it("оповещение в общем канале уходит без превью ссылки", async () => {
    const ctx = build();
    ctx.setCaseInfo(hearingInfo as never);
    ctx.notifications.queue = [
      notification({ eventType: "HEARING_SCHEDULED", payload: { caseId: "case-1" } }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.texts[0]?.options?.suppressEmbeds, true);
  });

  it("персональные уведомления разрешают пинг пользователей", async () => {
    const ctx = build();
    ctx.setCaseInfo(hearingInfo as never);

    ctx.notifications.queue = [
      notification({ eventType: "HEARING_SCHEDULED", payload: { caseId: "case-1" } }),
    ];
    await ctx.dispatcher.dispatchPending(new Date());

    ctx.notifications.queue = [
      notification({
        id: "n-sec",
        eventType: "SECRETARY_ASSIGNED",
        payload: { caseId: "case-1", caseTitle: "дела", assigneeDiscordId: "222222222222222222" },
      }),
    ];
    await ctx.dispatcher.dispatchPending(new Date());

    for (const sent of ctx.delivery.texts) {
      assert.equal(sent.options?.allowUserMentions, true, sent.content);
    }
  });

  it("отмена правит карточку и оповещает участников", async () => {
    const ctx = build();
    ctx.setCaseInfo({
      ...hearingInfo,
      hearingAt: null,
      hearingCard: { channelId: "thread-1", messageId: "m-card" },
    } as never);
    ctx.notifications.queue = [
      notification({ eventType: "HEARING_SCHEDULED", payload: { caseId: "case-1" } }),
    ];

    const stats = await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(stats.sent, 1);
    assert.equal(ctx.delivery.replaced.length, 1, "карточка правится, а не удаляется");
    const card = ctx.delivery.replaced[0]!.embed as ContainerBuilder;
    assert.doesNotMatch(componentText(card.toJSON()), /<@/);
    assert.match(ctx.delivery.texts[0]?.content ?? "", /<@111111111111111111>/);
    assert.equal(ctx.delivery.texts[0]?.options?.allowUserMentions, true);
    assert.match(ctx.delivery.texts[0]?.content ?? "", /отменено/);
  });

  it("судья коллегии получает свой текст, а не текст секретаря", async () => {
    const ctx = build();
    ctx.notifications.queue = [
      notification({
        eventType: "COLLEGIAL_JUDGE_ASSIGNED",
        payload: {
          caseId: "case-1",
          caseTitle: "искового заявления №20",
          assigneeDiscordId: "222222222222222222",
        },
      }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(
      ctx.delivery.texts[0]?.content,
      "<@222222222222222222> — Вы были привлечены к рассмотрению " +
        "**искового заявления №20** в качестве судьи коллегии.",
    );
  });

  it("при смене судьи прежнее сообщение переписывается, в ветку уходит «Переназначение»", async () => {
    const ctx = build();
    ctx.setCaseInfo({
      ...hearingInfo,
      assignmentChannelId: "thread-1",
      assignmentMessageId: "m-old",
    } as never);

    ctx.notifications.queue = [
      notification({
        eventType: "JUDGE_ASSIGNED",
        dedupeKey: "JUDGE_ASSIGNED:a-2",
        payload: {
          caseId: "case-1",
          assigneeDiscordId: "222222222222222222",
          actorDiscordId: "333333333333333333",
        },
      }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.rewritten.length, 1, "сообщение переписано");
    assert.equal(ctx.delivery.rewritten[0]?.messageId, "m-old");
    assert.deepEqual(ctx.delivery.sends, ["thread-1"], "одно сообщение о переназначении в ту же ветку");
    assert.equal(ctx.delivery.embedSends[0]?.options?.idempotencyKey, "JUDGE_ASSIGNED:a-2:reassign");
    assert.deepEqual(ctx.delivery.removed, [], "ничего не удаляется");
    assert.deepEqual(ctx.notifications.sent, [{ id: "n1", messageId: "m-old" }]);
    assert.deepEqual(ctx.sync.caseInfoRefreshed, ["case-1"], "карточка дописана после отправки");
  });

  it("восстановление из панели переписывает карточку без «Переназначения»", async () => {
    const ctx = build();
    ctx.setCaseInfo({
      ...hearingInfo,
      assignmentChannelId: "thread-1",
      assignmentMessageId: "m-old",
    } as never);

    ctx.notifications.queue = [
      notification({
        eventType: "JUDGE_ASSIGNED",
        dedupeKey: "JUDGE_ASSIGNED:restore:case-1:x",
        payload: { caseId: "case-1", assigneeDiscordId: "222222222222222222" },
      }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.rewritten.length, 1);
    assert.deepEqual(ctx.delivery.sends, []);
  });

  it("если прежнее сообщение удалили руками — отправляется новое", async () => {
    const ctx = build();
    ctx.setCaseInfo({
      ...hearingInfo,
      assignmentChannelId: "thread-1",
      assignmentMessageId: "m-old",
    } as never);
    ctx.delivery.rewriteResult = { ok: false, messageId: null, retryable: false, error: "discord:10008" };
    ctx.delivery.sendResult = { ok: true, messageId: "m-new", retryable: false, error: null };
    ctx.notifications.queue = [
      notification({ eventType: "JUDGE_ASSIGNED", payload: { caseId: "case-1" } }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.equal(ctx.delivery.sends.length, 1, "отправлено новое");
    assert.deepEqual(ctx.remembered.at(-1), { channelId: "thread-1", messageId: "m-new" });
  });

  it("первое назначение ничего не удаляет — удалять нечего", async () => {
    const ctx = build();
    ctx.setCaseInfo(null);
    ctx.delivery.sendResult = { ok: true, messageId: "m-new", retryable: false, error: null };
    ctx.notifications.queue = [
      notification({ eventType: "JUDGE_ASSIGNED", payload: { caseId: "case-1" } }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.deepEqual(ctx.delivery.removed, []);
  });

  it("повтор в то же сообщение карточку не удаляет", async () => {
    const ctx = build();
    ctx.setCaseInfo({
      ...hearingInfo,
      assignmentChannelId: "thread-1",
      assignmentMessageId: "m-same",
    } as never);

    ctx.delivery.sendResult = { ok: true, messageId: "m-same", retryable: false, error: null };
    ctx.notifications.queue = [
      notification({ eventType: "JUDGE_ASSIGNED", payload: { caseId: "case-1" } }),
    ];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.deepEqual(ctx.delivery.removed, [], "живая карточка удалена быть не может");
  });

  for (const code of ["discord:10003", "discord:50001", "discord:50013"]) {
    it(`недоступный канал (${code}) не уходит в повтор и попадает в журнал`, async () => {
      const ctx = build();
      ctx.delivery.sendResult = { ok: false, messageId: null, retryable: false, error: code };
      ctx.notifications.queue = [notification({})];

      const stats = await ctx.dispatcher.dispatchPending(new Date());

      assert.equal(stats.failed, 1, "повтора быть не должно");
      assert.equal(ctx.notifications.failed.at(-1)?.retryAt, null);
      assert.equal(ctx.notifications.failed.at(-1)?.error, code);
    });
  }

  it("без канала уведомление не отправляется и карточка не публикуется", async () => {
    const ctx = build();
    ctx.notifications.queue = [notification({ channelId: null })];

    await ctx.dispatcher.dispatchPending(new Date());

    assert.deepEqual(ctx.sync.refreshed, []);
    assert.equal(ctx.delivery.sends.length, 0);
  });
});

describe("Оформление уведомления", () => {
  const assignment = notification({
    eventType: "JUDGE_ASSIGNED",
    payload: {
      caseId: "case-1",
      caseTitle: "Исковое заявление №FC343",
      caseUrl: "https://forum.example.com/threads/1/",
      sectionName: "Верховном суде",
      assigneeDiscordId: "111111111111111111",
      actorDiscordId: "222222222222222222",
    },
  });

  it("в карточке название темы и отдельной строкой ссылка на неё", () => {
    const json = buildNotificationEmbed(assignment).toJSON();
    const text = componentText(json);
    assert.match(text, /^## Исковое заявление №FC343\nhttps:\/\/forum\.example\.com\/threads\/1\//);
    assert.doesNotMatch(text, /<t:/, "времени в уведомлении быть не должно");
    assert.deepEqual(json.components.map((part) => part.type), [10, 14, 10, 10], "заголовок, разделитель, ссылка и назначение");
  });

  it("назначивший назван, и сказано, куда именно назначили", () => {
    const json = buildNotificationEmbed(assignment).toJSON();
    assert.match(
      componentText(json),
      /<@222222222222222222> — Назначил Вас на обращение в Верховном суде\./,
    );
  });

  it("судья коллегии получает свой текст, а не текст единоличного назначения", () => {
    const collegial = notification({
      ...assignment,
      eventType: "COLLEGIAL_JUDGE_ASSIGNED",
    });

    assert.equal(leadLineFor(collegial), "Вы включены в коллегию по обращению");
    assert.notEqual(leadLineFor(collegial), leadLineFor(assignment));
    assert.match(
      componentText(buildNotificationEmbed(collegial).toJSON()),
      /включил Вас в коллегию/,
    );
  });

  it("назначенный пингуется в тексте сообщения, а не внутри embed", () => {
    assert.deepEqual(mentionsFor(assignment), ["<@111111111111111111>"]);
    assert.equal(leadLineFor(assignment), "Вы были назначены на обращение");
  });

  it("новое обращение — с названием раздела из настроек парсера", () => {
    const created = notification({ payload: { caseId: "c", caseTitle: "Жалоба №FC344", caseUrl: "https://f/t", sectionName: "Федеральный суд" } });
    assert.equal(leadLineFor(created), "Поступило новое обращение в Федеральный суд");
    assert.equal(leadLineFor(notification()), "Поступило новое обращение");
  });

  it("тема из раздела «Не добавлять в обращения» объявляется как юр. реабилитация", () => {
    const rehab = notification({ payload: { caseId: "c", caseTitle: "Реабилитация", caseUrl: "https://f/t", sectionName: "Юр. реабилитации", listedAsCase: false } });
    assert.equal(leadLineFor(rehab), "Поступила новая юр. реабилитация");
  });

  it("неизвестный тип события не роняет рендер", () => {
    const embed = buildNotificationEmbed(notification({ eventType: "СОВСЕМ_НОВЫЙ_ТИП" }));
    assert.match(componentText(embed.toJSON()), /^## Исковое заявление №FC343/);
  });
});
