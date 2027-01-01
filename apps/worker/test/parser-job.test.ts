import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { ParserConfigRecord, ParserConfigRepository, ParserRunRepository } from "@court/core";
import { runParserJob, type ParserJobDeps } from "../src/jobs/parser.job";

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as import("@court/shared").Logger;

class FakeRuns implements ParserRunRepository {
  readonly started: { parserConfigId: string; isManual: boolean }[] = [];
  readonly finished: { id: string; status: string; errorText: string | null }[] = [];

  async start(parserConfigId: string, isManual: boolean) {
    this.started.push({ parserConfigId, isManual });
    return { id: `run-${this.started.length}` };
  }

  async claimQueued() {
    return [];
  }

  async finish(runId: string, result: { status: string; errorText?: string | null }) {
    this.finished.push({ id: runId, status: result.status, errorText: result.errorText ?? null });
  }
}

const config = (over: Partial<ParserConfigRecord> = {}): ParserConfigRecord =>
  ({
    id: "cfg-1",
    serverId: "srv-1",
    name: "Верховный суд",
    adapter: "xenforo-html",
    baseUrl: "https://forum.example.com",
    sectionUrl: "https://forum.example.com/forums/1/",
    intervalSeconds: 300,
    isEnabled: false,
    selectors: {},
    maxPages: 1,
    threadMaxPages: 1,
    includeSticky: false,
    addToCases: true,
    requestTimeoutMs: 15_000,
    userAgent: null,
    consecutiveFailures: 0,
    defaultStatusId: null,
    deadlineHours: 72,
    displayName: "Верховный суд",
    notifyEnabled: true,
    notifyChannelId: null,
    forumChannelId: null,
    notifyMentions: [],
    ...over,
  }) as ParserConfigRecord;

function build(found: ParserConfigRecord | null) {
  const runs = new FakeRuns();
  const parserConfigs: ParserConfigRepository = {
    async listEnabled() {
      return [];
    },
    async getById() {
      return found;
    },
  };

  const deps = {
    parserConfigs,
    parserRuns: runs,
    locks: { acquire: async () => "token", release: async () => undefined },
    env: { JOB_LOCK_TTL_SECONDS: 600 },
    logger: silentLogger,
  } as unknown as ParserJobDeps;

  return { runs, deps };
}

describe("runParserJob — записи о прогонах", () => {
  it("закрывает ручной прогон, если раздел уже удалён", async () => {
    const ctx = build(null);

    const result = await runParserJob(ctx.deps, {
      parserConfigId: "cfg-1",
      isManual: true,
      existingRunId: "run-queued",
    });

    assert.equal(result.status, "FAILED");
    assert.deepEqual(
      ctx.runs.finished.map((r) => ({ id: r.id, status: r.status })),
      [{ id: "run-queued", status: "FAILED" }],
      "поставленная в очередь запись не должна остаться в RUNNING",
    );
  });

  it("выключенный раздел по расписанию не обходит и лишних записей не плодит", async () => {
    const ctx = build(config({ isEnabled: false }));

    const result = await runParserJob(ctx.deps, { parserConfigId: "cfg-1" });

    assert.equal(result.status, "SKIPPED_LOCKED");
    assert.equal(ctx.runs.started.length, 0);
    assert.equal(ctx.runs.finished.length, 0);
  });
});
