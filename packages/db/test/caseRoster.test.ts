import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import pg from "pg";

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/court_test";

const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 5 });

const ready = pool
  .query("SELECT 1")
  .then(() => true)
  .catch(() => false);

type Ctx = { skip: (reason?: string) => void };

async function requireDb(t: Ctx): Promise<boolean> {
  if (await ready) return true;
  t.skip("PostgreSQL недоступен — задайте TEST_DATABASE_URL");
  return false;
}

async function seedResolvedCase(terminal: boolean) {
  const serverId = randomUUID();
  const userId = randomUUID();
  const memberId = randomUUID();
  const caseId = randomUUID();
  const statusId = randomUUID();

  await pool.query(
    `INSERT INTO servers (id, discord_guild_id, name, created_at, updated_at)
     VALUES ($1, $2, 'test', NOW(), NOW())`,
    [serverId, `guild-${serverId.slice(0, 8)}`],
  );

  await pool.query(
    `INSERT INTO users (id, discord_user_id, username, created_at, updated_at)
     VALUES ($1, $2, 'judge', NOW(), NOW())`,
    [userId, `discord-${userId.slice(0, 8)}`],
  );

  await pool.query(
    `INSERT INTO server_members (id, server_id, user_id, display_name, is_active, created_at, updated_at)
     VALUES ($1, $2, $3, 'Иванов Иван', true, NOW(), NOW())`,
    [memberId, serverId, userId],
  );

  await pool.query(
    `INSERT INTO case_statuses (id, server_id, name, is_terminal, sort_order, created_at, updated_at)
     VALUES ($1, $2, 'Рассмотрено', $3, 1, NOW(), NOW())`,
    [statusId, serverId, terminal],
  );

  await pool.query(
    `INSERT INTO cases (id, server_id, external_id, url, title, status_id, discovered_at, created_at, updated_at)
     VALUES ($1, $2, $3, 'https://example.com/t/1', 'Иск №1', $4, NOW(), NOW(), NOW())`,
    [caseId, serverId, `ext-${caseId.slice(0, 8)}`, statusId],
  );

  await pool.query(
    `INSERT INTO case_assignments (id, case_id, member_id, role, active_flag, is_presiding, assigned_at)
     VALUES ($1, $2, $3, 'JUDGE', true, true, NOW())`,
    [randomUUID(), caseId, memberId],
  );

  return { serverId, caseId, memberId };
}

after(async () => {
  await pool.end().catch(() => undefined);
});

describe("Состав рассмотренного обращения", () => {
  it("судья остаётся в карточке после окончательного статуса", async (t) => {
    if (!(await requireDb(t))) return;

    const { caseId } = await seedResolvedCase(true);

    const { rows } = await pool.query(
      `SELECT m.display_name
       FROM case_assignments a
       JOIN server_members m ON m.id = a.member_id
       WHERE a.case_id = $1 AND a.active_flag IS TRUE`,
      [caseId],
    );

    assert.equal(rows.length, 1, "состав рассмотренного дела должен сохраняться");
    assert.equal(rows[0].display_name, "Иванов Иван");
  });

  it("рассмотренное дело не попадает в нагрузку судьи", async (t) => {
    if (!(await requireDb(t))) return;

    const { serverId } = await seedResolvedCase(true);

    const { rows } = await pool.query(
      `SELECT count(*)::int AS n
       FROM case_assignments a
       JOIN cases c ON c.id = a.case_id
       LEFT JOIN case_statuses s ON s.id = c.status_id
       WHERE a.active_flag IS TRUE
         AND c.server_id = $1
         AND c.archived_at IS NULL
         AND (s.id IS NULL OR s.is_terminal = false)`,
      [serverId],
    );

    assert.equal(rows[0].n, 0, "отбор по статусу, а не по снятию назначения");
  });

  it("нерассмотренное дело в нагрузке остаётся", async (t) => {
    if (!(await requireDb(t))) return;

    const { serverId } = await seedResolvedCase(false);

    const { rows } = await pool.query(
      `SELECT count(*)::int AS n
       FROM case_assignments a
       JOIN cases c ON c.id = a.case_id
       LEFT JOIN case_statuses s ON s.id = c.status_id
       WHERE a.active_flag IS TRUE
         AND c.server_id = $1
         AND c.archived_at IS NULL
         AND (s.id IS NULL OR s.is_terminal = false)`,
      [serverId],
    );

    assert.equal(rows[0].n, 1);
  });

  it("председательствующий остаётся отмеченным", async (t) => {
    if (!(await requireDb(t))) return;

    const { caseId } = await seedResolvedCase(true);

    const { rows } = await pool.query(
      "SELECT is_presiding FROM case_assignments WHERE case_id = $1 AND active_flag IS TRUE",
      [caseId],
    );

    assert.equal(rows[0].is_presiding, true);
  });
});
