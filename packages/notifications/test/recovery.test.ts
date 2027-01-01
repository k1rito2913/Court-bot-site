import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type {
  CaseInfoRepository,
  NotificationRepository,
  PendingNotificationRecord,
  RoleBindingRepository,
} from "@court/core";
import { NotificationDispatcher } from "../src/dispatcher";
import type { DeliveryResult, MessageDelivery, SendOptions, TextOptions } from "../src/delivery";
import type { DiscordSync } from "../src/sync";
import { buildApprovalComponents, buildApprovalEmbed } from "../src/embeds/approval.embed";
import { classifyProbeError, restorableBody } from "../src/recovery-client";
import { buildParolePostEmbed, buildRehabilitationPostEmbed } from "../src/embeds/submission.embed";
import { componentText } from "./component-text";

const ok = (messageId: string, threadId?: string): DeliveryResult => ({
  ok: true,
  messageId,
  ...(threadId ? { threadId } : {}),
  retryable: false,
  error: null,
});
const gone: DeliveryResult = { ok: false, messageId: null, retryable: false, error: "discord:10003" };

const logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  child: () => logger,
} as never;

class Notifications implements NotificationRepository {
  readonly sent: { id: string; messageId: string | null; channelId?: string | null }[] = [];
  readonly failed: string[] = [];
  async enqueue() {
    return { enqueued: true };
  }
  async claimPending() {
    return [];
  }
  async markSent(id: string, messageId: string | null, channelId?: string | null) {
    this.sent.push({ id, messageId, channelId });
  }
  async markFailed(id: string) {
    this.failed.push(id);
  }
  async markSkipped() {}
  async markAwaitingChannel() {}
  async reapStale() {
    return { requeued: 0, deadLettered: 0 };
  }
}

class Delivery implements MessageDelivery {
  readonly calls: { method: string; channelId: string; options?: SendOptions | TextOptions }[] = [];
  constructor(private readonly answer: (method: string, channelId: string) => DeliveryResult) {}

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


  async send(channelId: string, _e: unknown, _c?: string, _k?: unknown, options?: SendOptions) {
    this.calls.push({ method: "send", channelId, options });
    return this.answer("send", channelId);
  }
  async sendText(channelId: string, _content: string, options?: TextOptions) {
    this.calls.push({ method: "sendText", channelId, options });
    return this.answer("sendText", channelId);
  }
  async sendToForum(channelId: string, _n: string, _e: unknown, _c?: string, _k?: unknown, options?: SendOptions) {
    this.calls.push({ method: "sendToForum", channelId, options });
    return this.answer("sendToForum", channelId);
  }
  async rewrite(channelId: string) {
    this.calls.push({ method: "rewrite", channelId });
    return this.answer("rewrite", channelId);
  }
  async trimEmbeds() {
    return ok("x");
  }
  async replaceWithEmbed() {
    return ok("x");
  }
  async edit() {
    return ok("x");
  }
  async remove() {
    return ok("x");
  }
  async replaceEmbed() {
    return ok("x");
  }
}

function caseInfo(over: Record<string, unknown> = {}) {
  return {
    serverId: "srv",
    caseTitle: "Иск",
    caseUrl: "https://forum.test/threads/1",
    assignmentChannelId: "thread-old",
    assignmentMessageId: "thread-old",
    presidingJudgeDiscordId: "100000000000000001",
    presidingJudgeName: "Судья",
    assignedAt: new Date(),
    statusName: null,
    isCollegial: false,
    panelJudges: [],
    secretaries: [],
    hearingAt: new Date("2026-10-01T12:00:00Z"),
    hearingPlace: null,
    hearingIsOpen: true,
    hearingCard: null,
    hearingNotice: null,
    parties: { PLAINTIFF: [], PROSECUTOR: [], DEFENDANT: [] },
    ...over,
  };
}

function build(delivery: Delivery, info: ReturnType<typeof caseInfo>) {
  const notifications = new Notifications();
  const state = { forgotten: 0, remembered: [] as string[], notices: [] as unknown[] };

  const cases: CaseInfoRepository = {
    async rememberAssignmentMessage(_caseId, channelId) {
      state.remembered.push(channelId);
    },
    async forgetAssignmentMessage() {
      state.forgotten++;
      info.assignmentChannelId = null as never;
      info.assignmentMessageId = null as never;
    },
    async getCaseInfo() {
      return info as never;
    },
    async saveParties() {},
    async rememberHearingMessages(_caseId, messages) {
      state.notices.push(messages);
    },
  };

  const roles: RoleBindingRepository = { get: async () => [], set: async () => {} };
  const sync = { publishCaseCard: async () => null } as unknown as DiscordSync;

  const dispatcher = new NotificationDispatcher(
    { notifications, delivery, cases, roles, sync, logger },
    { batchSize: 10, concurrency: 1, maxAttempts: 5, retryBaseDelayMs: 1 },
  );
  return { dispatcher, notifications, state };
}

const record = (over: Partial<PendingNotificationRecord>): PendingNotificationRecord => ({
  id: "n-1",
  serverId: "srv",
  eventType: "JUDGE_ASSIGNED",
  dedupeKey: "JUDGE_ASSIGNED:a-1",
  payload: { caseId: "case-1", caseTitle: "Иск", caseUrl: "https://forum.test/threads/1" },
  attempts: 1,
  channelId: "forum-1",
  channelKind: "FORUM",
  mentions: [],
  isEnabled: true,
  ...over,
});

describe("Удалённая ветка обращения", () => {
  it("назначение открывает новую ветку вместо вечной ошибки Unknown Channel", async () => {
    const delivery = new Delivery((method, channel) =>
      channel === "thread-old" ? gone : method === "sendToForum" ? ok("thread-new", "thread-new") : ok("m"),
    );
    const { dispatcher, notifications, state } = build(delivery, caseInfo());

    assert.equal(await dispatcher.dispatchSingle(record({})), "sent");
    assert.equal(state.forgotten, 1);
    assert.deepEqual(state.remembered, ["thread-new"]);
    assert.equal(notifications.sent[0]!.channelId, "thread-new");
    assert.equal(delivery.calls.at(-1)!.options?.track?.kind, "CASE_THREAD");
  });

  it("событие ветки уходит в запасной канал, а не пропадает", async () => {
    const delivery = new Delivery((_method, channel) => (channel === "thread-old" ? gone : ok("m-2")));
    const { dispatcher, notifications, state } = build(delivery, caseInfo());

    const outcome = await dispatcher.dispatchSingle(
      record({ eventType: "CASE_STALE", dedupeKey: "CASE_STALE:1", channelId: "chan-1", channelKind: "TEXT" }),
    );

    assert.equal(outcome, "sent");
    assert.equal(state.forgotten, 1);
    assert.deepEqual(notifications.sent[0], { id: "n-1", messageId: "m-2", channelId: "chan-1" });
  });
});

describe("Оповещение о заседании", () => {
  it("после смены канала заседаний уходит в новый канал, а не ответом в старый", async () => {
    const delivery = new Delivery(() => ok("notice-2"));
    const info = caseInfo({
      assignmentChannelId: null,
      hearingNotice: { channelId: "hearings-old", messageId: "notice-1" },
    });
    const { dispatcher, state } = build(delivery, info);

    await dispatcher.dispatchSingle(
      record({ eventType: "HEARING_SCHEDULED", dedupeKey: "H:1", channelId: "hearings-new", channelKind: "TEXT" }),
    );

    const text = delivery.calls.find((c) => c.method === "sendText")!;
    assert.equal(text.channelId, "hearings-new");
    assert.equal(text.options?.replyToMessageId, undefined);
    assert.deepEqual(state.notices.at(-1), { notice: { channelId: "hearings-new", messageId: "notice-2" } });
  });
});

describe("Отозванная заявка на подтверждение", () => {
  const view = {
    approvalId: "a-1",
    caseTitle: "Иск",
    caseUrl: "https://forum.test/threads/1",
    statusName: "Рассмотрено",
    requestedByDiscordId: "100000000000000001",
    decision: null,
    inThread: true,
  };

  it("теряет кнопки и не выглядит ожидающей", () => {
    assert.deepEqual(buildApprovalComponents({ ...view, cancelled: true }), []);
    assert.equal(buildApprovalComponents(view).length, 1);
    assert.match(componentText(buildApprovalEmbed({ ...view, cancelled: true }).toJSON()), /Заявка отозвана/);
  });
});

describe("Восстановление: служебные функции", () => {
  it("nonce прежней отправки не переносится в повтор", () => {
    assert.deepEqual(restorableBody({ content: "x", nonce: "abc", enforce_nonce: true }), { content: "x" });
  });

  it("коды Discord различаются по смыслу", () => {
    assert.equal(classifyProbeError({ code: 10008 }), "missing_message");
    assert.equal(classifyProbeError({ code: 10003 }), "missing_channel");
    assert.equal(classifyProbeError({ code: 50001 }), "no_access");
    assert.equal(classifyProbeError(new Error("timeout")), "unknown");
  });

  it("карточки заявок собираются так же, как в модальном окне", () => {
    const rehab = buildRehabilitationPostEmbed({
      submittedByDiscordId: "100000000000000001",
      submittedByName: "Kirito Polarized",
      subjectNickname: "Name Surname",
      subjectPassport: "123456",
      amountCents: 10_000_000,
      documentUrl: "https://forum.test/1",
      createdAt: new Date("2026-09-01T00:00:00Z"),
    }).toJSON();
    const rehabText = componentText(rehab);

    assert.equal(rehab.type, 17);
    assert.match(rehabText, /^## Юридическая реабилитация/m);
    assert.match(rehabText, /\*\*Судья:\*\* Kirito Polarized \| <@100000000000000001>/);
    assert.match(rehabText, /\*\*Реабилитирован:\*\* Name Surname \| 123456/);
    assert.match(rehabText, /\*\*Оплачено:\*\* \$100\s*000/);
    assert.match(rehabText, /\*\*Заявление:\*\* https:\/\/forum\.test\/1/);

    const parole = buildParolePostEmbed({
      submittedByDiscordId: "100000000000000001",
      submittedByName: null,
      subjectNickname: "Name",
      subjectPassport: "654321",
      articles: "ст. 158",
      amountCents: 5_000_000,
      documentUrl: "https://forum.test/2",
      createdAt: new Date(),
    }).toJSON();
    const paroleText = componentText(parole);
    assert.equal(parole.type, 17);
    assert.match(paroleText, /^## УДО$/m);
    assert.match(paroleText, /\*\*Судья:\*\* <@100000000000000001>/);
    assert.match(paroleText, /\*\*Освобождён:\*\* Name \| 654321/);
    assert.match(paroleText, /\*\*Статьи:\*\* ст\. 158/);
    assert.match(paroleText, /\*\*Оплачено:\*\* 50\s*000/);
    assert.match(paroleText, /\*\*Заявление:\*\* https:\/\/forum\.test\/2/);
    assert.equal(
      componentText(buildParolePostEmbed({
        submittedByDiscordId: "1",
        submittedByName: "*Kirito*",
        subjectNickname: "N",
        subjectPassport: null,
        articles: "a",
        amountCents: 100,
        documentUrl: "https://x.test",
        createdAt: new Date(),
      }).toJSON()).match(/\*\*Судья:\*\* ([^\n]*)/)?.[1],
      "\\*Kirito\\* | <@1>",
    );
  });

  it("показывает статьи УДО в одной строке даже при переносах в исходном тексте", () => {
    const paroleText = componentText(buildParolePostEmbed({
      submittedByDiscordId: "1",
      submittedByName: null,
      subjectNickname: "N",
      subjectPassport: null,
      articles: "ст. 158\nч. 2\r\n  \nст. 159",
      amountCents: 100,
      documentUrl: "https://x.test",
      createdAt: new Date(),
    }).toJSON());

    assert.match(paroleText, /\*\*Статьи:\*\* ст\. 158 ч\. 2 ст\. 159/);
  });
});
