import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { ApprovalMessenger } from "../src/approvals";
import { APPROVE_PREFIX, REJECT_PREFIX, buildApprovalComponents, buildApprovalEmbed } from "../src/embeds/approval.embed";
import type { MessageDelivery } from "../src/delivery";
import { componentText } from "./component-text";

const DECIDED_AT = new Date("2026-09-13T13:34:00Z");

const base = {
  approvalId: "a-1",
  caseTitle: "Исковое заявление №FC346",
  caseUrl: "https://forum.example.com/threads/346/",
  statusName: "Рассмотрено",
  requestedByDiscordId: "111111111111111111",
};

const settled = {
  ...base,
  decision: {
    approved: true,
    deciderDiscordId: "222222222222222222",
    decidedAt: DECIDED_AT,
  },
};

const json = (
  view: Parameters<typeof buildApprovalEmbed>[0],
  options?: Parameters<typeof buildApprovalEmbed>[1],
) => buildApprovalEmbed(view, options).toJSON();
const text = (view: Parameters<typeof buildApprovalEmbed>[0]) => componentText(json(view));

const fieldValue = (view: Parameters<typeof buildApprovalEmbed>[0], name: string): string | undefined =>
  text(view).match(new RegExp(`\\*\\*${name}:\\*\\* ([^\\n]*)`))?.[1];

describe("Embed по решению ( §12)", () => {
  it("в ветке не дублирует название обращения и ссылку", () => {
    const embed = json({ ...settled, inThread: true });

    assert.equal(embed.type, 17);
    assert.ok(!text({ ...settled, inThread: true }).includes(base.caseTitle));
    assert.ok(!text({ ...settled, inThread: true }).includes(base.caseUrl));
  });

  it("вне ветки название и ссылка остаются", () => {
    const embed = json({ ...settled, inThread: false });

    assert.ok(componentText(embed).includes(`[${base.caseTitle}](${base.caseUrl})`));
  });

  it("показывает статус, запросившего и принявшего решение", () => {
    const view = { ...settled, inThread: true };

    assert.match(text(view), /Решение подтверждено/);
    assert.equal(fieldValue(view, "Статус"), "Рассмотрено");
    assert.equal(fieldValue(view, "Запросил"), "<@111111111111111111>");
    assert.equal(fieldValue(view, "Принял решение"), "<@222222222222222222>");
    assert.ok(text(view).includes(`<t:${Math.floor(DECIDED_AT.getTime() / 1000)}:F>`));
  });

  it("отказ отличается формулировкой и цветом", () => {
    const rejected = json({
      ...settled,
      decision: { ...settled.decision, approved: false },
      inThread: true,
    });

    assert.match(text({ ...settled, decision: { ...settled.decision, approved: false }, inThread: true }), /Решение отклонено/);
    assert.notEqual(rejected.accent_color, json({ ...settled, inThread: true }).accent_color);
  });

  it("до решения показывает запрошенный статус и не показывает решившего", () => {
    const pending = { ...base, decision: null, inThread: true };
    const components = json(pending).components;

    assert.equal(fieldValue(pending, "Запрошенный статус"), "Рассмотрено");
    assert.equal(fieldValue(pending, "Принял решение"), undefined);
    assert.equal(buildApprovalComponents(pending).length, 1, "кнопки на месте");
    assert.deepEqual(components.slice(-2).map((part) => part.type), [14, 1]);
    const row = components.at(-1);
    assert.equal(row?.type, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(row.components)), [
      { type: 2, custom_id: `${APPROVE_PREFIX}:a-1`, label: "Подтвердить", style: 3 },
      { type: 2, custom_id: `${REJECT_PREFIX}:a-1`, label: "Отклонить", style: 4 },
    ]);
    assert.deepEqual(json(pending, { includeButtons: false }).components.map((part) => part.type), [10, 14, 10]);
  });

  it("после решения снимает кнопки", () => {
    assert.equal(buildApprovalComponents(settled).length, 0);
    assert.ok(json({ ...settled, inThread: true }).components?.every((part) => part.type !== 1));
    assert.ok(json({ ...base, decision: null, cancelled: true, inThread: true }).components?.every((part) => part.type !== 1));
  });
});

describe("Подтверждение решения — одно сообщение ( §11)", () => {
  it("бот отправляет упоминание роли и единственный ряд кнопок внутри карточки", async () => {
    const calls: Parameters<MessageDelivery["send"]>[] = [];
    const delivery = {
      async send(...args: Parameters<MessageDelivery["send"]>) {
        calls.push(args);
        return { ok: true, messageId: "m-1", retryable: false, error: null };
      },
    } as MessageDelivery;
    const messenger = new ApprovalMessenger({
      delivery,
      bindings: { get: async () => ({ channelId: "channel-1" }) } as never,
      roles: { get: async () => ["333333333333333333"] } as never,
      cases: {} as never,
      logger: {} as never,
    });
    await messenger.requestDecision("server-1", { ...base, decision: null });
    assert.equal(calls.length, 1);
    const [, card, lead, outside] = calls[0]!;
    assert.ok(!Array.isArray(card));
    assert.equal(lead, "<@&333333333333333333>");
    assert.equal(outside, undefined);
    assert.equal(card.toJSON().components.filter((part) => part.type === 1).length, 1);
  });

  it("вебхук получает карточку без кнопок", async () => {
    let webhookEmbed: unknown;
    const delivery = {
      async sendToWebhook(_url: string, embed: { toJSON(): unknown }) {
        webhookEmbed = embed.toJSON();
        return { ok: true, messageId: "m-webhook", retryable: false, error: null };
      },
    } as unknown as MessageDelivery;
    const messenger = new ApprovalMessenger({
      delivery,
      bindings: { get: async () => ({ webhookUrl: "https://discord.com/api/webhooks/12345678901234567/abcdefghijklmnopqrstuvwx" }) } as never,
      roles: { get: async () => [] } as never,
      cases: { getCard: async () => null } as never,
      logger: { warn() {}, info() {}, error() {} } as never,
    });

    await messenger.requestDecision("server-1", { ...base, decision: null });

    const parts = (webhookEmbed as { components: { type: number }[] }).components;
    assert.ok(parts.every((part) => part.type !== 1));
  });

  it("правит исходное сообщение и не отправляет второе", async () => {
    const edits: { channelId: string; messageId: string }[] = [];
    let sends = 0;

    const delivery = {
      async edit(channelId: string, messageId: string) {
        edits.push({ channelId, messageId });
        return { ok: true, messageId, retryable: false, error: null };
      },
      async send() {
        sends += 1;
        return { ok: true, messageId: "m-2", retryable: false, error: null };
      },
    } as unknown as MessageDelivery;

    const messenger = new ApprovalMessenger({
      delivery,
      bindings: { get: async () => null } as never,
      roles: { get: async () => [] } as never,
      cases: { getCard: async () => null } as never,
      caseInfo: { getCaseInfo: async () => ({ assignmentChannelId: "thread-1" }) } as never,
      logger: { warn() {}, info() {}, error() {} } as never,
    });

    await messenger.settle(
      { channelId: "thread-1", messageId: "m-1" },
      { ...settled, caseId: "case-1" },
    );

    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0], { channelId: "thread-1", messageId: "m-1" });
    assert.equal(sends, 0, "второго embed быть не должно");
  });
});
