import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import pg from "pg";

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/court_test";

const CLAIM_WINDOW_SECONDS = 60;

const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 20 });

// skip в node:test считается при объявлении.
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

async function claim(client: pg.PoolClient | pg.Pool, serverId: string, now: Date, limit = 10) {
  const hideUntil = new Date(now.getTime() + CLAIM_WINDOW_SECONDS * 1_000);

  const { rows } = await client.query(
    `
    WITH candidate AS (
      SELECT id FROM notifications
      WHERE status = 'PENDING' AND scheduled_for <= $1 AND server_id = $4
      ORDER BY scheduled_for ASC
      FOR UPDATE SKIP LOCKED
      LIMIT $3
    )
    UPDATE notifications n
    SET status = 'PROCESSING',
        attempts = n.attempts + 1,
        processing_at = $1,
        scheduled_for = $2,
        updated_at = $1
    FROM candidate c
    WHERE n.id = c.id
      AND n.status = 'PENDING'
    RETURNING n.id, n.attempts
    `,
    [now, hideUntil, limit, serverId],
  );

  return rows as { id: string; attempts: number }[];
}

async function seedServer(): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO servers (id, discord_guild_id, name, created_at, updated_at)
     VALUES ($1, $2, 'test', NOW(), NOW())`,
    [id, `guild-${id.slice(0, 8)}`],
  );
  return id;
}

async function enqueue(serverId: string, dedupeKey: string): Promise<void> {
  await pool.query(
    `INSERT INTO notifications (id, server_id, event_type, dedupe_key, payload, status,
                                attempts, scheduled_for, created_at, updated_at)
     VALUES ($1, $2, 'CASE_CREATED', $3, '{}', 'PENDING', 0, NOW() - INTERVAL '1 minute', NOW(), NOW())
     ON CONFLICT (server_id, dedupe_key) DO NOTHING`,
    [randomUUID(), serverId, dedupeKey],
  );
}

after(async () => {
  await pool.end().catch(() => undefined);
});

describe("Очередь исходящих сообщений", () => {
  it("сто одновременных постановок одной операции дают одну строку", async (t) => {
    if (!(await requireDb(t))) return;

    const serverId = await seedServer();

    await Promise.all(
      Array.from({ length: 100 }, () => enqueue(serverId, "case-42:created")),
    );

    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM notifications WHERE server_id = $1",
      [serverId],
    );

    assert.equal(rows[0].n, 1);
  });

  it("сто одновременных захватов отдают строку одному воркеру", async (t) => {
    if (!(await requireDb(t))) return;

    const serverId = await seedServer();
    await enqueue(serverId, "case-43:created");

    const now = new Date();
    const results = await Promise.all(
      Array.from({ length: 100 }, async () => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const claimed = await claim(client, serverId, now);
          await client.query("COMMIT");
          return claimed;
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        } finally {
          client.release();
        }
      }),
    );

    assert.equal(results.flat().length, 1, "строку забрал ровно один воркер");
  });

  it("медленная отправка не приводит к повторному захвату", async (t) => {
    if (!(await requireDb(t))) return;

    const serverId = await seedServer();
    await enqueue(serverId, "case-44:created");

    const t0 = new Date();
    const first = await claim(pool, serverId, t0);
    assert.equal(first.length, 1, "первый захват состоялся");

    const later = new Date(t0.getTime() + (CLAIM_WINDOW_SECONDS + 5) * 1_000);
    const second = await claim(pool, serverId, later);

    assert.equal(second.length, 0, "вторая выдача той же строки недопустима");
  });

  it("счётчик попыток растёт при захвате, а не при записи результата", async (t) => {
    if (!(await requireDb(t))) return;

    const serverId = await seedServer();
    await enqueue(serverId, "case-45:created");

    const claimed = await claim(pool, serverId, new Date());

    assert.equal(claimed[0]?.attempts, 1, "иначе цикл «захват → падение» ничем не ограничен");
  });

  it("брошенная упавшим воркером строка возвращается в очередь", async (t) => {
    if (!(await requireDb(t))) return;

    const serverId = await seedServer();
    await enqueue(serverId, "case-47:created");

    const [claimed] = await claim(pool, serverId, new Date());

    await pool.query(
      "UPDATE notifications SET processing_at = NOW() - INTERVAL '10 minutes' WHERE id = $1",
      [claimed!.id],
    );

    const { rowCount } = await pool.query(
      `UPDATE notifications SET status = 'PENDING', scheduled_for = NOW(), processing_at = NULL
       WHERE status = 'PROCESSING' AND processing_at < NOW() - INTERVAL '5 minutes'
         AND attempts < 5 AND server_id = $1`,
      [serverId],
    );

    assert.equal(rowCount, 1);

    const again = await claim(pool, serverId, new Date());
    assert.equal(again.length, 1, "после возврата строку можно забрать снова");
  });

  it("исчерпавшая попытки строка уходит в FAILED, а не в бесконечный повтор", async (t) => {
    if (!(await requireDb(t))) return;

    const serverId = await seedServer();
    await enqueue(serverId, "case-48:created");
    await pool.query("UPDATE notifications SET attempts = 5 WHERE server_id = $1", [serverId]);

    const [claimed] = await claim(pool, serverId, new Date());
    await pool.query(
      "UPDATE notifications SET processing_at = NOW() - INTERVAL '10 minutes' WHERE id = $1",
      [claimed!.id],
    );

    await pool.query(
      `UPDATE notifications SET status = 'FAILED', failed_at = NOW()
       WHERE status = 'PROCESSING' AND processing_at < NOW() - INTERVAL '5 minutes'
         AND attempts >= 5 AND server_id = $1`,
      [serverId],
    );

    const { rows } = await pool.query(
      "SELECT status FROM notifications WHERE server_id = $1",
      [serverId],
    );

    assert.equal(rows[0].status, "FAILED");
  });

  it("переход в SENT разрешён только из PROCESSING", async (t) => {
    if (!(await requireDb(t))) return;

    const serverId = await seedServer();
    await enqueue(serverId, "case-46:created");

    const [claimed] = await claim(pool, serverId, new Date());

    await pool.query("UPDATE notifications SET status = 'PENDING' WHERE id = $1", [claimed!.id]);

    const { rowCount } = await pool.query(
      "UPDATE notifications SET status = 'SENT' WHERE id = $1 AND status = 'PROCESSING'",
      [claimed!.id],
    );

    assert.equal(rowCount, 0, "опоздавший воркер не должен закрывать чужую строку");
  });
});
