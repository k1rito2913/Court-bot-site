import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { PrismaClient } from "../src/generated/client";
import { PrismaCaseRepository, PrismaStaleRepository } from "../src/repositories";

describe("Prisma stale case repository", () => {
  it("uses the later status change or judge reply as the stale start and filters before take", async () => {
    const statusChangedAt = new Date("2026-01-01T00:00:00Z");
    const lastJudgeReplyAt = new Date("2026-01-04T00:00:00Z");
    const query: { args?: Record<string, unknown> } = {};
    const prisma = {
      case: {
        findMany: async (args: Record<string, unknown>) => {
          query.args = args;
          return [{
            id: "case-1",
            serverId: "server-1",
            title: "Case",
            url: "https://example.test/case",
            statusChangedAt,
            discoveredAt: new Date("2025-12-01T00:00:00Z"),
            lastJudgeReplyAt,
            staleRemindedAt: null,
            remindersMutedUntil: null,
          }];
        },
      },
    } as unknown as PrismaClient;
    const repo = new PrismaStaleRepository(prisma);
    const result = await repo.listStale("server-1", new Date("2026-01-10T00:00:00Z"), 7);

    assert.equal(result[0]?.since.getTime(), lastJudgeReplyAt.getTime());
    assert.equal(query.args?.take, 7);
    const where = query.args?.where as { AND: Array<Record<string, unknown>> };
    assert.deepEqual(where.AND[1], {
      OR: [{ lastJudgeReplyAt: null }, { lastJudgeReplyAt: { lt: new Date("2026-01-10T00:00:00Z") } }],
    });
  });
});

describe("Prisma case activity repository", () => {
  it("guards the judge reply timestamp and updates the rest of the patch in the same transaction", async () => {
    const calls: Array<{ method: string; args: Record<string, unknown> }> = [];
    const tx = {
      case: {
        updateMany: async (args: Record<string, unknown>) => { calls.push({ method: "updateMany", args }); return { count: 1 }; },
        update: async (args: Record<string, unknown>) => { calls.push({ method: "update", args }); return {}; },
      },
    };
    const prisma = {
      case: tx.case,
      $transaction: async <T>(callback: (transaction: typeof tx) => Promise<T>) => callback(tx),
    } as unknown as PrismaClient;
    const repo = new PrismaCaseRepository(prisma);
    const replyAt = new Date("2026-02-02T00:00:00Z");
    const activityAt = new Date("2026-02-03T00:00:00Z");

    await repo.updateActivity("case-1", { lastJudgeReplyAt: replyAt, lastActivityAt: activityAt, repliesCount: 3 });

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, "updateMany");
    assert.deepEqual(calls[0]?.args.where, {
      id: "case-1",
      OR: [{ lastJudgeReplyAt: null }, { lastJudgeReplyAt: { lt: replyAt } }],
    });
    assert.deepEqual(calls[0]?.args.data, { lastJudgeReplyAt: replyAt });
    assert.equal(calls[1]?.method, "update");
    assert.deepEqual(calls[1]?.args.data, { lastActivityAt: activityAt, repliesCount: 3 });
  });

  it("keeps patches without a judge reply on the direct update path", async () => {
    const calls: Record<string, unknown>[] = [];
    const prisma = {
      case: { update: async (args: Record<string, unknown>) => { calls.push(args); return {}; } },
    } as unknown as PrismaClient;
    const repo = new PrismaCaseRepository(prisma);
    const activityAt = new Date("2026-02-03T00:00:00Z");

    await repo.updateActivity("case-1", { lastActivityAt: activityAt });

    assert.deepEqual(calls, [{ where: { id: "case-1" }, data: { lastActivityAt: activityAt } }]);
  });
});
