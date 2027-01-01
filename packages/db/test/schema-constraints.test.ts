import { strict as assert } from "node:assert";
import { after, before, describe, it } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS = join(import.meta.dirname, "../prisma/migrations");

let db: PGlite;

const SERVER_ID = "11111111-1111-1111-1111-111111111111";
const USER_ID = "22222222-2222-2222-2222-222222222222";
const MEMBER_ID = "33333333-3333-3333-3333-333333333333";
const POSITION_ID = "44444444-4444-4444-4444-444444444444";

before(async () => {
  db = new PGlite();

  for (const name of readdirSync(MIGRATIONS).filter((entry) => !entry.includes(".")).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS, name, "migration.sql"), "utf8"));
  }

  await db.exec(`
    INSERT INTO servers (id, discord_guild_id, name, updated_at)
      VALUES ('${SERVER_ID}', 'guild-1', 'Тест', NOW());
    INSERT INTO users (id, discord_user_id, username, updated_at)
      VALUES ('${USER_ID}', 'user-1', 'tester', NOW());
    INSERT INTO server_members (id, server_id, user_id, updated_at)
      VALUES ('${MEMBER_ID}', '${SERVER_ID}', '${USER_ID}', NOW());
    INSERT INTO positions (id, server_id, name, updated_at)
      VALUES ('${POSITION_ID}', '${SERVER_ID}', 'Судья', NOW());
  `);
});

after(async () => {
  await db?.close();
});

async function failure(sql: string): Promise<string | null> {
  try {
    await db.query(sql);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

const operation = (over: Record<string, string> = {}) => {
  const values = {
    server_id: `'${SERVER_ID}'`,
    type: "'CLAIM'",
    member_id: `'${MEMBER_ID}'`,
    amount_total: "1000",
    amount_organization: "0",
    amount_employee: "1000",
    organization_percent: "0",
    idempotency_key: "'claim:case-1'",
    ...over,
  };

  return `INSERT INTO financial_operations (id, ${Object.keys(values).join(", ")}, updated_at)
          VALUES (gen_random_uuid(), ${Object.values(values).join(", ")}, NOW())`;
};

describe("Миграции", () => {
  it("таблицы лежат в схемах своих модулей, public — только типы и служебная история", async () => {
    const rows = await db.query<{ schemaname: string; tablename: string }>(
      "SELECT schemaname, tablename FROM pg_tables WHERE tablename IN ('users', 'sessions', 'servers', 'cases', 'permissions', 'notifications', 'financial_operations')",
    );
    const where = Object.fromEntries(rows.rows.map((r) => [r.tablename, r.schemaname]));
    assert.deepEqual(where, {
      users: "users",
      sessions: "users",
      servers: "servers",
      cases: "moderation",
      permissions: "admin",
      notifications: "discord",
      financial_operations: "payments",
    });
    const leftInPublic = await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
    assert.deepEqual(leftInPublic.rows, []);
    await db.query("SELECT count(*) FROM cases");
  });

  it("применяются подряд без ошибок и создают все таблицы", async () => {
    const tables = await db.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname IN ('public', 'users', 'servers', 'discord', 'payments', 'moderation', 'admin')",
    );
    const names = new Set(tables.rows.map((row) => row.tablename));

    for (const expected of [
      "financial_operations",
      "legal_rehabilitations",
      "paroles",
      "service_prices",
      "bonus_payouts",
      "bonus_shares",
      "economy_settings",
    ]) {
      assert.ok(names.has(expected), `таблица ${expected} не создана`);
    }
  });
});

describe("Защита от повторного начисления ( §14, §18)", () => {
  it("одна и та же операция не проходит дважды", async () => {
    assert.equal(await failure(operation({ idempotency_key: "'claim:dup'" })), null);

    const second = await failure(operation({ idempotency_key: "'claim:dup'" }));

    assert.ok(second, "вторая вставка должна быть отклонена базой");
    assert.match(second, /idempotency/);
  });

  it("тот же ключ на другом сервере проходит", async () => {
    const other = "55555555-5555-5555-5555-555555555555";
    await db.exec(`INSERT INTO servers (id, discord_guild_id, name, updated_at)
                   VALUES ('${other}', 'guild-2', 'Второй', NOW())`);

    assert.equal(await failure(operation({ idempotency_key: "'claim:shared'" })), null);
    assert.equal(
      await failure(
        operation({ idempotency_key: "'claim:shared'", server_id: `'${other}'`, member_id: "NULL" }),
      ),
      null,
    );
  });
});

describe("Целостность сумм ( §16, §30)", () => {
  it("доли обязаны сходиться с общей суммой", async () => {
    const broken = await failure(
      operation({
        idempotency_key: "'claim:unbalanced'",
        amount_total: "1000",
        amount_organization: "300",
        amount_employee: "600",
      }),
    );

    assert.ok(broken, "расхождение долей должно быть отклонено");
    assert.match(broken, /amounts_balance/);
  });

  it("корректное деление проходит", async () => {
    assert.equal(
      await failure(
        operation({
          idempotency_key: "'rehab:ok'",
          type: "'LEGAL_REHABILITATION'",
          amount_total: "10000000",
          amount_organization: "2000000",
          amount_employee: "8000000",
          organization_percent: "20",
        }),
      ),
      null,
    );
  });

  it("отрицательные суммы отклоняются везде, кроме ручной корректировки", async () => {
    const claim = await failure(
      operation({
        idempotency_key: "'claim:negative'",
        amount_total: "-500",
        amount_employee: "-500",
      }),
    );
    assert.ok(claim, "отрицательное начисление за иск должно быть отклонено");

    assert.equal(
      await failure(
        operation({
          idempotency_key: "'adj:negative'",
          type: "'ADJUSTMENT'",
          amount_total: "-500",
          amount_employee: "-500",
        }),
      ),
      null,
    );
  });

  it("процент организации вне диапазона 0–100 не сохраняется", async () => {
    const broken = await failure(
      `INSERT INTO economy_settings (server_id, organization_percent, updated_at)
       VALUES ('${SERVER_ID}', 150, NOW())`,
    );

    assert.ok(broken);
    assert.match(broken, /percent_range/);
  });
});

describe("Цены услуг ( §17)", () => {
  it("вторая действующая цена на ту же услугу отклоняется", async () => {
    const insert = (from: string, to: string) =>
      `INSERT INTO service_prices (id, server_id, key, name, price, effective_from, effective_to)
       VALUES (gen_random_uuid(), '${SERVER_ID}', 'claim_os', 'ОС', 1000000, '${from}', ${to})`;

    assert.equal(await failure(insert("2026-01-01", "NULL")), null);

    const duplicate = await failure(insert("2026-06-01", "NULL"));
    assert.ok(duplicate, "вторая действующая цена должна быть отклонена");
  });

  it("закрытые цены сохраняются в истории без ограничений", async () => {
    const closed = `INSERT INTO service_prices (id, server_id, key, name, price, effective_from, effective_to)
                    VALUES (gen_random_uuid(), '${SERVER_ID}', 'claim_as', 'АС', 1500000, '2025-01-01', '2025-06-01')`;

    assert.equal(await failure(closed), null);
    assert.equal(await failure(closed), null, "история цен может содержать любые периоды");
  });
});

describe("Мягкое снятие с должности ( §7)", () => {
  it("снятая строка продолжает занимать место в должности", async () => {
    const insert = `INSERT INTO position_members (id, position_id, member_id)
                    VALUES (gen_random_uuid(), '${POSITION_ID}', '${MEMBER_ID}')`;

    assert.equal(await failure(insert), null);

    await db.query(
      `UPDATE position_members SET removed_at = NOW() WHERE member_id = '${MEMBER_ID}'`,
    );

    assert.ok(await failure(insert), "вторая строка на ту же пару не должна создаваться");

    await db.query(
      `UPDATE position_members SET removed_at = NULL WHERE member_id = '${MEMBER_ID}'`,
    );

    const active = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM position_members
       WHERE member_id = '${MEMBER_ID}' AND removed_at IS NULL`,
    );

    assert.equal(active.rows[0]?.count, "1", "должность должна вернуться одной строкой");
  });
});

describe("Премии ( §20)", () => {
  const PAYOUT_ID = "66666666-6666-6666-6666-666666666666";

  it("один сотрудник получает в одной выдаче одну долю", async () => {
    await db.query(
      `INSERT INTO bonus_payouts (id, server_id, fund_amount, created_by_id)
       VALUES ('${PAYOUT_ID}', '${SERVER_ID}', 10000000, '${USER_ID}')`,
    );

    const share = `INSERT INTO bonus_shares (id, payout_id, member_id, amount)
                   VALUES (gen_random_uuid(), '${PAYOUT_ID}', '${MEMBER_ID}', 4000000)`;

    assert.equal(await failure(share), null);
    assert.ok(await failure(share), "вторая доля тому же сотруднику должна быть отклонена");
  });

  it("автора выдачи нельзя удалить, пока выдача существует", async () => {
    const removal = await failure(`DELETE FROM users WHERE id = '${USER_ID}'`);

    assert.ok(removal, "удаление автора должно быть заблокировано внешним ключом");
  });
});

describe("Список на премии как документ ( §5)", () => {
  const PAYOUT = "77777777-7777-7777-7777-777777777777";

  it("снимок получателя переживает смену должности и ника", async () => {
    await db.query(
      `INSERT INTO bonus_payouts (id, server_id, fund_amount, created_by_id)
       VALUES ($1, $2, 5000, $3)`,
      [PAYOUT, SERVER_ID, USER_ID],
    );

    await db.query(
      `INSERT INTO bonus_shares (id, payout_id, member_id, amount,
                                 member_nickname, member_passport, position_name)
       VALUES (gen_random_uuid(), $1, $2, 5000, 'Иван Иванов', '998877', 'Судья')`,
      [PAYOUT, MEMBER_ID],
    );

    await db.query(
      `UPDATE server_members SET display_name = 'Другое имя', passport_number = '000' WHERE id = $1`,
      [MEMBER_ID],
    );

    const rows = await db.query<{ member_nickname: string; position_name: string }>(
      `SELECT member_nickname, position_name FROM bonus_shares WHERE payout_id = $1`,
      [PAYOUT],
    );

    assert.equal(rows.rows[0]?.member_nickname, "Иван Иванов");
    assert.equal(rows.rows[0]?.position_name, "Судья");
  });

  it("отметка о выдаче не сохраняется без автора", async () => {
    const broken = await failure(
      `UPDATE bonus_shares SET issued_at = NOW() WHERE payout_id = '${PAYOUT}'`,
    );

    assert.ok(broken);
    assert.match(broken, /issued_consistent/);
  });

  it("отметка с автором проходит и снимается вместе с ним", async () => {
    assert.equal(
      await failure(
        `UPDATE bonus_shares SET issued_at = NOW(), issued_by_id = '${USER_ID}' WHERE payout_id = '${PAYOUT}'`,
      ),
      null,
    );

    assert.equal(
      await failure(
        `UPDATE bonus_shares SET issued_at = NULL, issued_by_id = NULL WHERE payout_id = '${PAYOUT}'`,
      ),
      null,
    );
  });
});

describe("Заявки на окончательное решение", () => {
  const STATUS_ID = "55555555-5555-5555-5555-555555555555";
  const CASE_ID = "66666666-6666-6666-6666-666666666666";
  const approval = (state = "PENDING") =>
    `INSERT INTO status_approvals (id, server_id, case_id, status_id, state, requested_by_id)
     VALUES (gen_random_uuid(), '${SERVER_ID}', '${CASE_ID}', '${STATUS_ID}', '${state}', '${USER_ID}')`;

  before(async () => {
    await db.exec(`
      INSERT INTO case_statuses (id, server_id, name, requires_approval, updated_at)
        VALUES ('${STATUS_ID}', '${SERVER_ID}', 'Рассмотрено', true, NOW());
      INSERT INTO cases (id, server_id, external_id, url, title, updated_at)
        VALUES ('${CASE_ID}', '${SERVER_ID}', 'thread-approvals', 'https://forum.example/t/1', 'Иск', NOW());
    `);
  });

  it("вторая открытая заявка по тому же обращению отклоняется", async () => {
    assert.equal(await failure(approval()), null);
    const second = await failure(approval());
    assert.ok(second, "вторая PENDING-заявка должна быть отклонена");
    assert.match(second, /status_approvals_one_pending_key/);
  });

  it("решённые и отозванные заявки ограничением не затрагиваются", async () => {
    assert.equal(await failure(approval("APPROVED")), null);
    assert.equal(await failure(approval("CANCELLED")), null);
    assert.equal(await failure(approval("REJECTED")), null);
  });
});

describe("Одинаковые названия должностей и статусов", () => {
  it("две должности с одним именем на сервере допустимы", async () => {
    await db.query(
      `INSERT INTO positions (id, server_id, name, updated_at)
       VALUES (gen_random_uuid(), $1, 'Пристав', NOW())`,
      [SERVER_ID],
    );

    assert.equal(
      await failure(
        `INSERT INTO positions (id, server_id, name, updated_at)
         VALUES (gen_random_uuid(), '${SERVER_ID}', 'Пристав', NOW())`,
      ),
      null,
    );
  });

  it("два статуса с одним именем на сервере допустимы", async () => {
    for (let i = 0; i < 2; i++) {
      assert.equal(
        await failure(
          `INSERT INTO case_statuses (id, server_id, name, updated_at)
           VALUES (gen_random_uuid(), '${SERVER_ID}', 'На рассмотрении', NOW())`,
        ),
        null,
      );
    }
  });

  it("то же имя на другом сервере проходит", async () => {
    const other = "88888888-8888-8888-8888-888888888888";
    await db.query(
      `INSERT INTO servers (id, discord_guild_id, name, updated_at)
       VALUES ($1, 'guild-3', 'Третий', NOW())`,
      [other],
    );

    assert.equal(
      await failure(
        `INSERT INTO positions (id, server_id, name, updated_at)
         VALUES (gen_random_uuid(), '${other}', 'Пристав', NOW())`,
      ),
      null,
    );
  });
});
