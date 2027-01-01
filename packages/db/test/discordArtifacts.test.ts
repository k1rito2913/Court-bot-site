import { strict as assert } from "node:assert";
import { after, before, describe, it } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { SqlDiscordArtifactRepository } from "../src/discord-artifacts.repository";
import type { SqlExecutor } from "../src/sql-executor";

const MIGRATIONS = join(import.meta.dirname, "../prisma/migrations");
const SERVER_ID = "11111111-1111-1111-1111-111111111111";
const CASE_ID = "44444444-4444-4444-4444-444444444444";

let db: PGlite;
let repo: SqlDiscordArtifactRepository;

before(async () => {
  db = new PGlite();
  for (const name of readdirSync(MIGRATIONS).filter((entry) => !entry.includes(".")).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS, name, "migration.sql"), "utf8"));
  }
  const sql: SqlExecutor = {
    query: async (text, params = []) => (await db.query(text, params)).rows as never[],
  };
  repo = new SqlDiscordArtifactRepository(sql);

  await db.exec(`
    INSERT INTO servers (id, discord_guild_id, name, updated_at)
      VALUES ('${SERVER_ID}', 'guild-1', 'Тест', NOW());
  `);
});

after(async () => {
  await db?.close();
});

const base = {
  serverId: SERVER_ID,
  label: "Карточка обращения",
  channelId: "100000000000000001",
  body: { embeds: [{ title: "Дело" }] },
};

describe("Реестр опубликованного в Discord", () => {
  it("новая публикация в слоте вытесняет прежнюю", async () => {
    await repo.record({ ...base, kind: "CASE_CARD", slot: `case:${CASE_ID}:card`, caseId: CASE_ID, messageId: "m-1" });
    await repo.record({ ...base, kind: "CASE_CARD", slot: `case:${CASE_ID}:card`, caseId: CASE_ID, messageId: "m-2" });

    const live = await repo.list(SERVER_ID, { caseId: CASE_ID, limit: 10, offset: 0 });
    assert.equal(live.total, 1);
    assert.equal(live.items[0]!.messageId, "m-2");
    assert.deepEqual(live.items[0]!.body, { embeds: [{ title: "Дело" }] });

    const all = await repo.list(SERVER_ID, { caseId: CASE_ID, includeSuperseded: true, limit: 10, offset: 0 });
    assert.equal(all.total, 2);
    assert.ok(all.items.find((row) => row.messageId === "m-1")!.supersededAt);
  });

  it("разовые сообщения без слота друг друга не вытесняют", async () => {
    await repo.record({ ...base, kind: "DECISION_ANNOUNCEMENT", messageId: "d-1" });
    await repo.record({ ...base, kind: "DECISION_ANNOUNCEMENT", messageId: "d-2" });

    const { total } = await repo.list(SERVER_ID, { kind: "DECISION_ANNOUNCEMENT", limit: 10, offset: 0 });
    assert.equal(total, 2);
  });

  it("удаление сообщения и ветки отмечается у записей", async () => {
    const { id } = await repo.record({
      ...base,
      kind: "CASE_THREAD",
      slot: `case:${CASE_ID}:assignment`,
      channelId: "200000000000000002",
      parentChannelId: "300000000000000003",
      threadId: "200000000000000002",
      messageId: "200000000000000002",
    });

    assert.equal(await repo.markMessageMissing("d-1"), 1);
    assert.equal(await repo.markChannelMissing("200000000000000002"), 1);

    const row = await repo.get(SERVER_ID, id);
    assert.equal(row!.state, "CHANNEL_MISSING");
    assert.equal(row!.parentChannelId, "300000000000000003");

    const missing = await repo.list(SERVER_ID, { state: "MISSING", limit: 10, offset: 0 });
    assert.deepEqual(missing.items.map((r) => r.messageId), ["d-1"]);
  });

  it("проверка запоминает состояние, чужой сервер записи не видит", async () => {
    const { id } = await repo.record({ ...base, kind: "STATUS_PING", messageId: "p-1" });
    await repo.markState(id, "MISSING");

    const row = await repo.get(SERVER_ID, id);
    assert.equal(row!.state, "MISSING");
    assert.ok(row!.checkedAt);
    assert.equal(await repo.get("99999999-9999-9999-9999-999999999999", id), null);
  });
});
