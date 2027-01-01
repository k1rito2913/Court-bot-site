import { strict as assert } from "node:assert";
import { beforeEach, describe, it } from "node:test";
import { StaleCaseService, type StaleCase, type StaleRepository } from "../src/services/stale.service";

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as import("@court/shared").Logger;

class FakeCases implements StaleRepository {
  items: StaleCase[] = [];
  readonly reminded: string[] = [];

  async listStale(_serverId: string, olderThan: Date): Promise<StaleCase[]> {
    return this.items.filter((item) => item.since < olderThan);
  }

  async markReminded(caseId: string, at: Date): Promise<void> {
    this.reminded.push(caseId);
    const item = this.items.find((i) => i.id === caseId);
    if (item) item.remindedAt = at;
  }
}

class FakeOutbox {
  readonly sent: { eventType: string; payload: Record<string, unknown>; dedupeKey: string }[] = [];

  async enqueue(input: { eventType: string; payload: Record<string, unknown>; dedupeKey: string }) {
    if (this.sent.some((s) => s.dedupeKey === input.dedupeKey)) return { enqueued: false };
    this.sent.push(input);
    return { enqueued: true };
  }
}

const staleCase = (over: Partial<StaleCase> = {}): StaleCase => ({
  id: "case-1",
  serverId: "srv-1",
  title: "Исковое заявление №FC343",
  url: "https://forum.example.com/threads/343/",
  since: new Date("2026-09-01T00:00:00Z"),
  remindedAt: null,
  mutedUntil: null,
  ...over,
});

function build(now: Date, repeatHours = 24) {
  const cases = new FakeCases();
  const outbox = new FakeOutbox();
  const service = new StaleCaseService(
    { cases, outbox: outbox as never, clock: { now: () => new Date(now) }, logger: silentLogger },
    { thresholdHours: 72, repeatHours, batchSize: 50 },
  );
  return { cases, outbox, service };
}

describe("StaleCaseService — напоминания о простое", () => {
  let now: Date;
  beforeEach(() => {
    now = new Date("2026-09-05T00:00:00Z");
  });

  it("пингует роли ПВС и ЗПВС, а не конкретных людей", async () => {
    const ctx = build(now);
    ctx.cases.items = [staleCase()];

    await ctx.service.sweep("srv-1", ["111111111111111111", "222222222222222222"]);

    assert.equal(ctx.outbox.sent.length, 1);
    assert.deepEqual(ctx.outbox.sent[0]?.payload.overrideMentions, [
      "role:111111111111111111",
      "role:222222222222222222",
    ]);
  });

  it("молчит, пока порог в 72 часа не пройден", async () => {
    const ctx = build(now);
    ctx.cases.items = [staleCase({ since: new Date("2026-09-04T00:00:00Z") })];

    const result = await ctx.service.sweep("srv-1", ["111111111111111111"]);

    assert.equal(result.reminded, 0);
    assert.equal(ctx.outbox.sent.length, 0);
  });

  it("не повторяет напоминание чаще, чем раз в repeatHours", async () => {
    const ctx = build(now);
    ctx.cases.items = [staleCase({ remindedAt: new Date("2026-09-04T23:00:00Z") })];

    await ctx.service.sweep("srv-1", ["111111111111111111"]);
    assert.equal(ctx.outbox.sent.length, 0, "прошёл всего час");
  });

  it("пауза подавляет напоминания до истечения срока", async () => {
    const ctx = build(now);
    ctx.cases.items = [staleCase({ mutedUntil: new Date("2026-09-10T00:00:00Z") })];

    const result = await ctx.service.sweep("srv-1", ["111111111111111111"]);

    assert.equal(result.muted, 1);
    assert.equal(ctx.outbox.sent.length, 0);
  });

  it("после окончания паузы напоминание возвращается", async () => {
    const ctx = build(now);
    ctx.cases.items = [staleCase({ mutedUntil: new Date("2026-09-04T00:00:00Z") })];

    await ctx.service.sweep("srv-1", ["111111111111111111"]);

    assert.equal(ctx.outbox.sent.length, 1);
  });

  it("без настроенных ролей руководства никого не беспокоит", async () => {
    const ctx = build(now);
    ctx.cases.items = [staleCase()];

    await ctx.service.sweep("srv-1", []);

    assert.equal(ctx.outbox.sent.length, 0);
  });

  it("после ответа судьи новый простой не блокируется прежним напоминанием", async () => {
    const ctx = build(now, 168);
    const item = staleCase();
    ctx.cases.items = [item];
    const sweep = () => ctx.service.sweep("srv-1", ["111111111111111111"]);

    await sweep();
    item.since = new Date("2026-09-05T01:00:00Z");
    now.setTime(Date.parse("2026-09-08T00:59:00Z"));
    assert.equal((await sweep()).reminded, 0);
    now.setTime(Date.parse("2026-09-08T01:01:00Z"));
    await sweep();
    assert.equal(ctx.outbox.sent.length, 2);
    assert.equal(ctx.outbox.sent[1]?.payload.idleHours, 72);
    assert.equal((await sweep()).reminded, 0);
  });
});
