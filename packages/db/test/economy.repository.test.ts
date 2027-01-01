import { strict as assert } from "node:assert";
import { after, before, describe, it } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { EconomyService, silentEconomyLogger } from "./helpers";
import {
  SqlEconomySettingsRepository,
  SqlFinancialOperationRepository,
  SqlServicePriceRepository,
} from "../src/economy.repository";
import { fromCents, toCents, type SqlExecutor } from "../src/sql-executor";

const MIGRATIONS = join(import.meta.dirname, "../prisma/migrations");

const SERVER_ID = "11111111-1111-1111-1111-111111111111";
const USER_ID = "22222222-2222-2222-2222-222222222222";
const MEMBER_ID = "33333333-3333-3333-3333-333333333333";
const CASE_ID = "44444444-4444-4444-4444-444444444444";
const REHAB_ID = "55555555-5555-5555-5555-555555555555";

let db: PGlite;
let sql: SqlExecutor;
let operations: SqlFinancialOperationRepository;
let settings: SqlEconomySettingsRepository;
let prices: SqlServicePriceRepository;

before(async () => {
  db = new PGlite();

  for (const name of readdirSync(MIGRATIONS).filter((entry) => !entry.includes(".")).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS, name, "migration.sql"), "utf8"));
  }

  sql = { query: async (text, params = []) => (await db.query(text, params)).rows as never[] };

  operations = new SqlFinancialOperationRepository(sql);
  settings = new SqlEconomySettingsRepository(sql);
  prices = new SqlServicePriceRepository(sql);

  await db.exec(`
    INSERT INTO servers (id, discord_guild_id, name, updated_at)
      VALUES ('${SERVER_ID}', 'guild-1', 'Тест', NOW());
    INSERT INTO users (id, discord_user_id, username, updated_at)
      VALUES ('${USER_ID}', 'user-1', 'tester', NOW());
    INSERT INTO server_members (id, server_id, user_id, updated_at)
      VALUES ('${MEMBER_ID}', '${SERVER_ID}', '${USER_ID}', NOW());
    INSERT INTO cases (id, server_id, external_id, url, title, updated_at)
      VALUES ('${CASE_ID}', '${SERVER_ID}', 'ext-1', 'https://example.test/1', 'Исковое заявление', NOW());
    INSERT INTO legal_rehabilitations
      (id, server_id, member_id, employee_nickname, subject_nickname, amount, interaction_id, updated_at)
      VALUES ('${REHAB_ID}', '${SERVER_ID}', '${MEMBER_ID}', 'Tester', 'Subject', 100000.00, 'int-1', NOW());
  `);
});

after(async () => {
  await db?.close();
});

const input = (over: Record<string, unknown> = {}) =>
  ({
    serverId: SERVER_ID,
    type: "CLAIM" as const,
    memberId: MEMBER_ID,
    amountTotal: 1_000_000,
    amountOrganization: 0,
    amountEmployee: 1_000_000,
    organizationPercent: 0,
    idempotencyKey: "claim:case-1",
    source: "panel" as const,
    occurredAt: new Date("2026-09-13T10:00:00Z"),
    ...over,
  });

describe("Перевод сумм NUMERIC ↔ копейки", () => {
  it("не теряет точность на дробных значениях", () => {
    assert.equal(toCents("19.99"), 1999);
    assert.equal(toCents("0.01"), 1);
    assert.equal(toCents("100000.00"), 10_000_000);
    assert.equal(toCents("-15.50"), -1550);
  });

  it("переживает круговой перевод на любых значениях", () => {
    for (const cents of [0, 1, 99, 100, 1999, 10_000_000, 99_999_999_999_99, -1550]) {
      assert.equal(toCents(fromCents(cents)), cents, `${cents} не пережил круг`);
    }
  });

  it("пустое и отсутствующее значение — ноль, а не NaN", () => {
    assert.equal(toCents(null), 0);
    assert.equal(toCents(undefined), 0);
    assert.equal(toCents(""), 0);
  });
});

describe("Репозиторий финансовых операций", () => {
  it("создаёт операцию и читает её обратно без потерь", async () => {
    const result = await operations.createIfAbsent(
      input({
        idempotencyKey: "rehab:r1",
        type: "LEGAL_REHABILITATION",
        amountTotal: 10_000_000,
        amountOrganization: 2_000_000,
        amountEmployee: 8_000_000,
        organizationPercent: 20,
      }),
    );

    assert.equal(result.created, true);
    assert.equal(result.record.amountTotal, 10_000_000);
    assert.equal(result.record.amountOrganization, 2_000_000);
    assert.equal(result.record.amountEmployee, 8_000_000);
    assert.equal(result.record.organizationPercent, 20);
    assert.equal(result.record.status, "POSTED");
    assert.ok(result.record.occurredAt instanceof Date);
  });

  it("повторная вставка возвращает существующую запись, а не создаёт вторую", async () => {
    const first = await operations.createIfAbsent(input({ idempotencyKey: "claim:dup" }));
    const second = await operations.createIfAbsent(input({ idempotencyKey: "claim:dup" }));

    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(second.record.id, first.record.id, "должна вернуться та же строка");

    const rows = await sql.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM financial_operations WHERE idempotency_key = 'claim:dup'`,
    );
    assert.equal(rows[0]?.count, "1");
  });

  it("повтор не переписывает суммы уже проведённой операции", async () => {
    await operations.createIfAbsent(input({ idempotencyKey: "claim:frozen", amountTotal: 1000, amountEmployee: 1000 }));
    const repeat = await operations.createIfAbsent(
      input({ idempotencyKey: "claim:frozen", amountTotal: 999_999, amountEmployee: 999_999 }),
    );

    assert.equal(repeat.record.amountTotal, 1000, "сумма первой операции должна остаться");
  });

  it("находит операцию по ключу и возвращает null для неизвестного", async () => {
    await operations.createIfAbsent(input({ idempotencyKey: "claim:findable" }));

    assert.ok(await operations.findByIdempotencyKey(SERVER_ID, "claim:findable"));
    assert.equal(await operations.findByIdempotencyKey(SERVER_ID, "нет-такого"), null);
  });

  it("операция без сотрудника сохраняется", async () => {
    const result = await operations.createIfAbsent(
      input({ idempotencyKey: "adj:org", type: "ADJUSTMENT", memberId: null }),
    );

    assert.equal(result.record.memberId, null);
  });

  describe("Отмена ( §30)", () => {
    it("переводит операцию в REVERSED, не удаляя её", async () => {
      const created = await operations.createIfAbsent(input({ idempotencyKey: "claim:rev" }));
      await operations.reverse(created.record.id, "статус откачен", USER_ID);

      const after = await operations.findByIdempotencyKey(SERVER_ID, "claim:rev");

      assert.equal(after?.status, "REVERSED");
      assert.equal(after?.id, created.record.id, "строка остаётся в истории");
    });

    it("сохраняет причину и автора отмены", async () => {
      const created = await operations.createIfAbsent(input({ idempotencyKey: "claim:rev2" }));
      await operations.reverse(created.record.id, "ошибка оператора", USER_ID);

      const rows = await sql.query<{ reversed_reason: string; reversed_by_id: string }>(
        `SELECT reversed_reason, reversed_by_id FROM financial_operations WHERE id = $1`,
        [created.record.id],
      );

      assert.equal(rows[0]?.reversed_reason, "ошибка оператора");
      assert.equal(rows[0]?.reversed_by_id, USER_ID);
    });

    it("повторная отмена не перезаписывает первую", async () => {
      const created = await operations.createIfAbsent(input({ idempotencyKey: "claim:rev3" }));
      await operations.reverse(created.record.id, "первая причина", USER_ID);
      await operations.reverse(created.record.id, "вторая причина", null);

      const rows = await sql.query<{ reversed_reason: string }>(
        `SELECT reversed_reason FROM financial_operations WHERE id = $1`,
        [created.record.id],
      );

      assert.equal(rows[0]?.reversed_reason, "первая причина");
    });
  });
});

describe("Репозиторий настроек экономики", () => {
  it("возвращает null, когда настройки не заведены", async () => {
    assert.equal(await settings.get("99999999-9999-9999-9999-999999999999"), null);
  });

  it("читает процент организации без потери дробной части", async () => {
    await db.query(
      `INSERT INTO economy_settings (server_id, organization_percent, updated_at)
       VALUES ($1, 17.5, NOW())`,
      [SERVER_ID],
    );

    assert.equal((await settings.get(SERVER_ID))?.organizationPercent, 17.5);
  });
});

describe("Репозиторий цен услуг ( §17)", () => {
  it("возвращает действующую цену, игнорируя закрытые", async () => {
    await db.exec(`
      INSERT INTO service_prices (id, server_id, key, name, price, effective_from, effective_to)
        VALUES (gen_random_uuid(), '${SERVER_ID}', 'claim_os', 'ОС (старая)', 5000.00, '2025-01-01', '2026-01-01');
      INSERT INTO service_prices (id, server_id, key, name, price, effective_from)
        VALUES (gen_random_uuid(), '${SERVER_ID}', 'claim_os', 'ОС', 10000.00, '2026-01-01');
    `);

    const price = await prices.current(SERVER_ID, "claim_os");

    assert.equal(price?.price, 1_000_000);
    assert.equal(price?.name, "ОС");
  });

  it("возвращает null для незаведённой услуги", async () => {
    assert.equal(await prices.current(SERVER_ID, "нет-такой"), null);
  });

  it("выключенная услуга возвращается с флагом, а не скрывается", async () => {
    await db.exec(
      `INSERT INTO service_prices (id, server_id, key, name, price, is_active)
       VALUES (gen_random_uuid(), '${SERVER_ID}', 'claim_off', 'Выключенная', 1.00, false)`,
    );

    const price = await prices.current(SERVER_ID, "claim_off");

    assert.equal(price?.isActive, false);
  });
});

describe("Сервис начислений на настоящей базе ( §16, §18)", () => {
  it("делит сумму по проценту из настроек и сохраняет применённый процент", async () => {
    const service = new EconomyService({
      operations,
      settings,
      prices,
      logger: silentEconomyLogger,
    });

    const result = await service.accrueForRehabilitation({
      serverId: SERVER_ID,
      rehabilitationId: REHAB_ID,
      memberId: MEMBER_ID,
      amount: 10_000_000,
      occurredAt: new Date(),
    });

    assert.equal(result.record.amountOrganization, 1_750_000);
    assert.equal(result.record.amountEmployee, 8_250_000);
    assert.equal(result.record.organizationPercent, 17.5);
  });

  it("тройное начисление за один иск даёт одну операцию", async () => {
    const service = new EconomyService({
      operations,
      settings,
      prices,
      logger: silentEconomyLogger,
    });

    const claim = {
      serverId: SERVER_ID,
      caseId: CASE_ID,
      memberId: MEMBER_ID,
      serviceKey: "claim_os",
      occurredAt: new Date(),
    };

    await service.accrueForClaim(claim);
    await service.accrueForClaim(claim);
    await service.accrueForClaim(claim);

    const rows = await sql.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM financial_operations WHERE idempotency_key = $1`,
      [`claim:${claim.caseId}`],
    );

    assert.equal(rows[0]?.count, "1");
  });
});
