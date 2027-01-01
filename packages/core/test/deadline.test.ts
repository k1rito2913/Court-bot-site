import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { DeadlineService, type DeadlineCaseContext } from "../src/services/deadline.service";
import { FakeDeadlineRepository, FakeOutbox, silentLogger } from "./fakes";

const NOW = new Date("2026-09-10T12:00:00Z");

const context = (serverId: string): DeadlineCaseContext => ({
  serverId,
  title: "Исковое заявление",
  url: "https://forum.example.com/threads/1/",
  assigneeDiscordId: "111111111111111111",
});

async function seed(deadlines: FakeDeadlineRepository, serverId: string, dueAt: Date) {
  const { record } = await deadlines.createIfAbsent({
    serverId,
    caseId: `case-${serverId}`,
    triggerEventId: `event-${serverId}`,
    responsibleMemberId: null,
    expectedAction: "REVIEW_CLAIM",
    startedAt: new Date(dueAt.getTime() - 72 * 3_600_000),
    dueAt,
  });
  return record;
}

function build(deadlines: FakeDeadlineRepository, serverId: string, warningHours: number) {
  const outbox = new FakeOutbox();
  const service = new DeadlineService(
    { deadlines, outbox, clock: { now: () => NOW }, logger: silentLogger },
    { warningHours, escalationHours: 24, batchSize: 100, serverId },
  );
  return { outbox, service };
}

describe("DeadlineService — обход по окружениям", () => {
  it("не трогает дедлайны чужого сервера", async () => {
    const deadlines = new FakeDeadlineRepository();
    await seed(deadlines, "srv-1", new Date("2026-09-10T11:00:00Z"));
    const foreign = await seed(deadlines, "srv-2", new Date("2026-09-10T11:00:00Z"));

    const ctx = build(deadlines, "srv-1", 12);
    const result = await ctx.service.sweep(async () => context("srv-1"));

    assert.equal(result.overdue, 1);
    assert.equal(ctx.outbox.sent.length, 1);
    assert.equal(
      deadlines.escalations.some((e) => e.id === foreign.id),
      false,
      "дедлайн другого окружения остался нетронутым",
    );
  });

  it("применяет порог предупреждения именно своего сервера", async () => {
    const deadlines = new FakeDeadlineRepository();
    await seed(deadlines, "srv-1", new Date("2026-09-10T18:00:00Z"));

    const strict = build(deadlines, "srv-1", 2);
    assert.equal((await strict.service.sweep(async () => context("srv-1"))).warned, 0);

    const lax = build(deadlines, "srv-1", 12);
    assert.equal((await lax.service.sweep(async () => context("srv-1"))).warned, 1);
  });

  it("каждый уровень эскалации отправляется ровно один раз", async () => {
    const deadlines = new FakeDeadlineRepository();
    await seed(deadlines, "srv-1", new Date("2026-09-10T11:00:00Z"));

    const ctx = build(deadlines, "srv-1", 12);
    await ctx.service.sweep(async () => context("srv-1"));
    const repeated = await ctx.service.sweep(async () => context("srv-1"));

    assert.equal(repeated.warned + repeated.overdue + repeated.escalated, 0);
    assert.equal(ctx.outbox.sent.length, 1);
  });
});
