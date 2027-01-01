import { strict as assert } from "node:assert";
import { after, before, describe, it } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { calculateKpi, rankByKpi } from "@court/core";
import { SqlKpiRepository } from "../src/kpi.repository";
import type { SqlExecutor } from "../src/sql-executor";

const MIGRATIONS = join(import.meta.dirname, "../prisma/migrations");
const SERVER = "11111111-1111-1111-1111-111111111111";

const FROM = new Date("2026-09-01T00:00:00Z");
const TO = new Date("2026-10-01T00:00:00Z");

let db: PGlite;
let repo: SqlKpiRepository;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const JUDGE_A = uuid(1);
const JUDGE_B = uuid(2);
const ST_ACCEPTED = uuid(10);
const ST_RESOLVED = uuid(11);
const ST_REJECTED = uuid(12);
const ST_RETURNED = uuid(13);
const ST_NEUTRAL = uuid(14);

let caseSeq = 100;

async function addCase(options: {
  judge: string;
  statusId: string | null;
  assignedAt: string;
  resolvedAt?: string;
}): Promise<void> {
  const caseId = uuid(++caseSeq);

  await db.query(
    `INSERT INTO cases (id, server_id, external_id, url, title, status_id, status_changed_at, updated_at)
     VALUES ($1, $2, $3, $6, 'Иск', $4, $5, NOW())`,
    [caseId, SERVER, `ext-${caseSeq}`, options.statusId, options.resolvedAt ?? null, `https://example.test/${caseSeq}`],
  );

  await db.query(
    `INSERT INTO case_assignments (id, case_id, member_id, role, assigned_at, active_flag)
     VALUES (gen_random_uuid(), $1, $2, 'JUDGE', $3, true)`,
    [caseId, options.judge, options.assignedAt],
  );
}

before(async () => {
  db = new PGlite();

  for (const name of readdirSync(MIGRATIONS).filter((e) => !e.includes(".")).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS, name, "migration.sql"), "utf8"));
  }

  const sql: SqlExecutor = {
    query: async (text, params = []) => (await db.query(text, params)).rows as never[],
  };
  repo = new SqlKpiRepository(sql);

  await db.exec(`
    INSERT INTO servers (id, discord_guild_id, name, updated_at)
      VALUES ('${SERVER}', 'g1', 'Тест', NOW());

    INSERT INTO users (id, discord_user_id, username, updated_at) VALUES
      ('${uuid(21)}', 'd1', 'ivanov', NOW()),
      ('${uuid(22)}', 'd2', 'petrov', NOW());

    INSERT INTO server_members (id, server_id, user_id, display_name, updated_at) VALUES
      ('${JUDGE_A}', '${SERVER}', '${uuid(21)}', 'Иван Иванов', NOW()),
      ('${JUDGE_B}', '${SERVER}', '${uuid(22)}', 'Пётр Петров', NOW());

    INSERT INTO case_statuses (id, server_id, name, stat_kind, updated_at) VALUES
      ('${ST_ACCEPTED}', '${SERVER}', 'Принято к производству', 'ACCEPTED', NOW()),
      ('${ST_RESOLVED}', '${SERVER}', 'Рассмотрено', 'RESOLVED', NOW()),
      ('${ST_REJECTED}', '${SERVER}', 'Отказано', 'REJECTED', NOW()),
      ('${ST_RETURNED}', '${SERVER}', 'Требуется уточнение', 'RETURNED', NOW()),
      ('${ST_NEUTRAL}', '${SERVER}', 'На рассмотрении', 'NEUTRAL', NOW());
  `);

  for (let i = 0; i < 4; i += 1) {
    await addCase({
      judge: JUDGE_A,
      statusId: ST_RESOLVED,
      assignedAt: "2026-09-01T00:00:00Z",
      resolvedAt: "2026-10-16T00:00:00Z",
    });
  }
  for (let i = 0; i < 3; i += 1) {
    await addCase({ judge: JUDGE_A, statusId: ST_ACCEPTED, assignedAt: "2026-09-02T00:00:00Z" });
  }
  for (let i = 0; i < 2; i += 1) {
    await addCase({ judge: JUDGE_A, statusId: ST_RETURNED, assignedAt: "2026-09-03T00:00:00Z" });
  }
  await addCase({ judge: JUDGE_A, statusId: ST_NEUTRAL, assignedAt: "2026-09-03T00:00:00Z" });

  for (let i = 0; i < 29; i += 1) {
    await addCase({ judge: JUDGE_B, statusId: ST_ACCEPTED, assignedAt: "2026-09-05T00:00:00Z" });
  }
  await addCase({ judge: JUDGE_B, statusId: ST_REJECTED, assignedAt: "2026-09-05T00:00:00Z" });

  await addCase({ judge: JUDGE_A, statusId: ST_RESOLVED, assignedAt: "2026-08-15T00:00:00Z" });
  await addCase({ judge: JUDGE_A, statusId: ST_RESOLVED, assignedAt: "2026-10-05T00:00:00Z" });
});

after(async () => {
  await db?.close();
});

describe("Счётчики KPI ( §22)", () => {
  it("считает общую нагрузку только по назначенным за период делам", async () => {
    const counters = await repo.counters(SERVER, FROM, TO);

    assert.equal(counters.totalClaims, 40, "два дела вне периода не должны попасть");
  });

  it("разносит дела по судьям и видам статусов", async () => {
    const counters = await repo.counters(SERVER, FROM, TO);
    const ivan = counters.judges.find((j) => j.memberId === JUDGE_A)!;

    assert.equal(ivan.displayName, "Иван Иванов");
    assert.equal(ivan.judgeClaims, 10);
    assert.equal(ivan.accepted, 7, "рассмотренное было принято по определению");
    assert.equal(ivan.returned, 2, "только «оставлено без движения», без дел в работе");
    assert.equal(ivan.rejected, 0);
    assert.equal(ivan.resolved, 4);
  });

  it("отказ в принятии не попадает в принятые", async () => {
    const counters = await repo.counters(SERVER, FROM, TO);
    const petr = counters.judges.find((j) => j.memberId === JUDGE_B)!;

    assert.equal(petr.judgeClaims, 30);
    assert.equal(petr.accepted, 29);
    assert.equal(petr.rejected, 1);
  });

  it("средний срок считается только по доведённым до конца делам", async () => {
    const counters = await repo.counters(SERVER, FROM, TO);
    const ivan = counters.judges.find((j) => j.memberId === JUDGE_A)!;

    assert.ok(Math.abs(ivan.averageDays - 45) < 0.01, `получено ${ivan.averageDays}`);
  });

  it("без рассмотренных дел средний срок нулевой, а не NaN", async () => {
    const counters = await repo.counters(SERVER, FROM, TO);
    const petr = counters.judges.find((j) => j.memberId === JUDGE_B)!;

    assert.equal(petr.averageDays, 0);
    assert.ok(Number.isFinite(petr.averageDays));
  });

  it("судья, снятый с дела до решения, дело в нагрузку не получает", async () => {
    const from = new Date("2026-11-01T00:00:00Z");
    const to = new Date("2026-12-01T00:00:00Z");
    const caseId = uuid(++caseSeq);
    await db.query(
      `INSERT INTO cases (id, server_id, external_id, url, title, status_id, status_changed_at, updated_at)
       VALUES ($1, $2, $3, $4, 'Иск', $5, '2026-11-20T00:00:00Z', NOW())`,
      [caseId, SERVER, `ext-${caseSeq}`, `https://example.test/${caseSeq}`, ST_RESOLVED],
    );
    await db.query(
      `INSERT INTO case_assignments (id, case_id, member_id, role, assigned_at, active_flag, unassigned_at) VALUES
         (gen_random_uuid(), $1, $2, 'JUDGE', '2026-11-01T00:00:00Z', NULL, '2026-11-05T00:00:00Z'),
         (gen_random_uuid(), $1, $3, 'JUDGE', '2026-11-05T00:00:00Z', NULL, '2026-11-25T00:00:00Z')`,
      [caseId, JUDGE_A, JUDGE_B],
    );

    const counters = await repo.counters(SERVER, from, to);
    assert.equal(counters.totalClaims, 1);
    assert.deepEqual(counters.judges.map((j) => [j.memberId, j.judgeClaims, j.resolved, j.averageDays]), [[JUDGE_B, 1, 1, 15]]);
  });

  it("пустой период не ломает выборку", async () => {
    const counters = await repo.counters(
      SERVER,
      new Date("2020-01-01T00:00:00Z"),
      new Date("2020-02-01T00:00:00Z"),
    );

    assert.equal(counters.totalClaims, 0);
    assert.deepEqual(counters.judges, []);
  });
});

describe("KPI и рейтинг на настоящих данных ( §24, §26)", () => {
  it("даёт ровно пример из задания", async () => {
    const counters = await repo.counters(SERVER, FROM, TO);
    const ivan = counters.judges.find((j) => j.memberId === JUDGE_A)!;

    const kpi = calculateKpi({
      totalClaims: counters.totalClaims,
      judgeClaims: ivan.judgeClaims,
      accepted: ivan.accepted,
      returned: ivan.returned,
      rejected: ivan.rejected,
      averageDays: ivan.averageDays,
      normDays: 60,
    });

    assert.ok(Math.abs(kpi.load! - 0.25) < 1e-9);
    assert.ok(Math.abs(kpi.accept! - 0.7) < 1e-9);
    assert.ok(Math.abs(kpi.time! - 1.33) < 1e-9);
    assert.equal(kpi.percent, 75.4, "должно совпадать с примером из положения");
  });

  it("судья без завершённых дел попадает в рейтинг без места", async () => {
    const counters = await repo.counters(SERVER, FROM, TO);

    const ranked = rankByKpi(
      counters.judges.map((judge) => ({
        memberId: judge.memberId,
        displayName: judge.displayName,
        kpi: calculateKpi({
          totalClaims: counters.totalClaims,
          judgeClaims: judge.judgeClaims,
          accepted: judge.accepted,
          returned: judge.returned,
          rejected: judge.rejected,
          averageDays: judge.averageDays,
          normDays: 60,
        }),
      })),
    );

    const ivan = ranked.find((r) => r.memberId === JUDGE_A)!;
    const petr = ranked.find((r) => r.memberId === JUDGE_B)!;

    assert.equal(ivan.rank, 1);
    assert.equal(petr.rank, null, "без срока рассмотрения места нет");
    assert.equal(petr.kpi.reason, "no-resolution-time");
  });
});

describe("Состав не показывает снятых ( §4)", () => {
  const POSITION = uuid(90);

  before(async () => {
    await db.query(
      `INSERT INTO positions (id, server_id, name, updated_at) VALUES ($1, $2, 'Судья', NOW())`,
      [POSITION, SERVER],
    );
    await db.query(
      `INSERT INTO position_members (id, position_id, member_id) VALUES (gen_random_uuid(), $1, $2)`,
      [POSITION, JUDGE_A],
    );
    await db.query(
      `INSERT INTO position_members (id, position_id, member_id) VALUES (gen_random_uuid(), $1, $2)`,
      [POSITION, JUDGE_B],
    );
  });

  const visible = async () =>
    (
      await db.query<{ member_id: string }>(
        `SELECT pm.member_id
           FROM position_members pm
           JOIN server_members m ON m.id = pm.member_id
          WHERE pm.position_id = $1 AND pm.removed_at IS NULL AND m.is_active = true`,
        [POSITION],
      )
    ).rows.map((row) => row.member_id);

  it("снятый с должности исчезает из неё", async () => {
    assert.equal((await visible()).length, 2);

    await db.query(
      `UPDATE position_members SET removed_at = NOW() WHERE position_id = $1 AND member_id = $2`,
      [POSITION, JUDGE_A],
    );

    assert.deepEqual(await visible(), [JUDGE_B]);
  });

  it("выбывший из состава исчезает, даже если с должности не снят", async () => {
    await db.query(`UPDATE server_members SET is_active = false WHERE id = $1`, [JUDGE_B]);

    assert.deepEqual(await visible(), []);
  });

  it("возвращение восстанавливает должность", async () => {
    await db.query(`UPDATE server_members SET is_active = true WHERE id = $1`, [JUDGE_B]);

    assert.deepEqual(await visible(), [JUDGE_B]);
  });
});

describe("Доска состава читает то же, что и панель ( §4)", () => {
  const POSITION = uuid(91);
  const MEMBER = uuid(92);
  const USER = uuid(93);

  before(async () => {
    await db.exec(`
      INSERT INTO users (id, discord_user_id, username, updated_at)
        VALUES ('${USER}', 'd9', 'board', NOW());
      INSERT INTO server_members (id, server_id, user_id, display_name, updated_at)
        VALUES ('${MEMBER}', '${SERVER}', '${USER}', 'Доскин', NOW());
      INSERT INTO positions (id, server_id, name, is_active, updated_at)
        VALUES ('${POSITION}', '${SERVER}', 'Секретарь', true, NOW());
      INSERT INTO position_members (id, position_id, member_id)
        VALUES (gen_random_uuid(), '${POSITION}', '${MEMBER}');
    `);
  });

  const onBoard = async () =>
    (
      await db.query<{ member_id: string }>(
        `SELECT pm.member_id
           FROM positions p
           JOIN position_members pm ON pm.position_id = p.id
           JOIN server_members m ON m.id = pm.member_id
          WHERE p.server_id = $1 AND p.deleted_at IS NULL AND p.is_active = true
            AND pm.removed_at IS NULL AND m.is_active = true
            AND p.id = $2`,
        [SERVER, POSITION],
      )
    ).rows.map((row) => row.member_id);

  it("снятый с должности пропадает и с доски", async () => {
    assert.deepEqual(await onBoard(), [MEMBER]);

    await db.query(
      `UPDATE position_members SET removed_at = NOW() WHERE position_id = $1 AND member_id = $2`,
      [POSITION, MEMBER],
    );

    assert.deepEqual(await onBoard(), [], "доска не должна показывать снятого");
  });
});
