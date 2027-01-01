import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  EconomyService,
  claimAccrualDecision,
  splitByPercent,
  suggestedBonusFund,
  validateBonusDistribution,
} from "../src/services/economy.service";
import type {
  Cents,
  CreateFinancialOperationInput,
  EconomySettingsRecord,
  FinancialOperationRecord,
  ServicePriceRecord,
} from "../src/ports";
import { silentLogger } from "./fakes";

class FakeOperations {
  readonly rows: FinancialOperationRecord[] = [];
  private seq = 0;

  async createIfAbsent(input: CreateFinancialOperationInput) {
    const existing = this.rows.find(
      (row) => row.serverId === input.serverId && row.idempotencyKey === input.idempotencyKey,
    );
    if (existing) return { created: false, record: existing };

    const record: FinancialOperationRecord = {
      id: `op-${++this.seq}`,
      serverId: input.serverId,
      type: input.type,
      status: "POSTED",
      memberId: input.memberId,
      amountTotal: input.amountTotal,
      amountOrganization: input.amountOrganization,
      amountEmployee: input.amountEmployee,
      organizationPercent: input.organizationPercent,
      idempotencyKey: input.idempotencyKey,
      caseId: input.caseId ?? null,
      occurredAt: input.occurredAt,
    };
    this.rows.push(record);
    return { created: true, record };
  }

  async findByIdempotencyKey(serverId: string, idempotencyKey: string) {
    return (
      this.rows.find((row) => row.serverId === serverId && row.idempotencyKey === idempotencyKey) ??
      null
    );
  }

  async reverse(id: string, _reason: string, _by: string | null) {
    const row = this.rows.find((r) => r.id === id);
    if (row) row.status = "REVERSED";
  }
}

const build = (over: { percent?: number; price?: ServicePriceRecord | null } = {}) => {
  const operations = new FakeOperations();
  const settings: EconomySettingsRecord | null =
    over.percent === undefined ? null : { organizationPercent: over.percent, currency: "USD" };

  const price =
    over.price === undefined
      ? { key: "claim_os", name: "ОС", price: 1_000_000, isActive: true }
      : over.price;

  const service = new EconomyService({
    operations: operations as never,
    settings: { get: async () => settings },
    prices: { current: async () => price },
    logger: silentLogger,
  });

  return { service, operations };
};

const now = new Date("2026-09-13T10:00:00Z");

describe("Деление суммы по проценту ( §16)", () => {
  it("пример из задания: 100 000 при 20% — это 20 000 и 80 000", () => {
    const split = splitByPercent(10_000_000, 20);

    assert.equal(split.organization, 2_000_000);
    assert.equal(split.employee, 8_000_000);
    assert.equal(split.percent, 20);
  });

  it("доли всегда в сумме дают целое, без потерянной копейки", () => {
    for (const total of [1, 3, 7, 101, 999, 100_001, 123_457]) {
      for (const percent of [0, 1, 7.5, 20, 33.33, 50, 99.99, 100]) {
        const split = splitByPercent(total, percent);
        assert.equal(
          split.organization + split.employee,
          total,
          `${total} при ${percent}% разошлось`,
        );
        assert.ok(split.organization >= 0 && split.employee >= 0);
      }
    }
  });

  it("процент вне диапазона приводится к границам", () => {
    assert.equal(splitByPercent(1000, -5).percent, 0);
    assert.equal(splitByPercent(1000, 150).percent, 100);
    assert.equal(splitByPercent(1000, Number.NaN).percent, 0);
  });

  it("при 100% сотруднику не остаётся ничего, при 0% — всё", () => {
    assert.equal(splitByPercent(5000, 100).employee, 0);
    assert.equal(splitByPercent(5000, 0).organization, 0);
    assert.equal(splitByPercent(5000, 0).employee, 5000);
  });
});

describe("Начисление за иск ( §18)", () => {
  const claim = { serverId: "s1", caseId: "case-1", memberId: "m1", serviceKey: "claim_os", occurredAt: now };

  it("начисляет стоимость иска целиком организации", async () => {
    const { service, operations } = build();
    const result = await service.accrueForClaim(claim);

    assert.equal(result.status, "accrued");
    assert.equal(operations.rows.length, 1);
    assert.equal(operations.rows[0]?.amountTotal, 1_000_000);
    assert.equal(operations.rows[0]?.amountOrganization, 1_000_000);
    assert.equal(operations.rows[0]?.amountEmployee, 0);
    assert.equal(operations.rows[0]?.memberId, "m1");
    assert.equal(operations.rows[0]?.caseId, "case-1");
  });

  it("повторная смена статуса не создаёт второй операции", async () => {
    const { service, operations } = build();

    const first = await service.accrueForClaim(claim);
    const second = await service.accrueForClaim(claim);
    const third = await service.accrueForClaim(claim);

    assert.equal(operations.rows.length, 1, "должна быть ровно одна операция");
    assert.equal(first.status === "accrued" && first.created, true);
    assert.equal(second.status === "accrued" && second.created, false);
    assert.equal(third.status === "accrued" && third.created, false);
  });

  it("ключ привязан к делу, а не к событию — у разных дел операции разные", async () => {
    const { service, operations } = build();

    await service.accrueForClaim(claim);
    await service.accrueForClaim({ ...claim, caseId: "case-2" });

    assert.equal(operations.rows.length, 2);
  });

  it("без заданной стоимости начисление пропускается, а не падает", async () => {
    const { service, operations } = build({ price: null });
    const result = await service.accrueForClaim(claim);

    assert.equal(result.status, "no-price");
    assert.equal(operations.rows.length, 0);
  });

  it("выключенная услуга не начисляется", async () => {
    const { service } = build({ price: { key: "claim_os", name: "ОС", price: 500, isActive: false } });

    assert.equal((await service.accrueForClaim(claim)).status, "no-price");
  });

  it("откат статуса отменяет операцию, не удаляя её", async () => {
    const { service, operations } = build();
    await service.accrueForClaim(claim);

    const reversed = await service.reverseClaim("s1", "case-1", "статус откачен", "u1");

    assert.equal(reversed, true);
    assert.equal(operations.rows.length, 1, "запись остаётся в истории");
    assert.equal(operations.rows[0]?.status, "REVERSED");
  });

  it("повторный откат безопасен и ничего не меняет", async () => {
    const { service } = build();
    await service.accrueForClaim(claim);

    assert.equal(await service.reverseClaim("s1", "case-1", "r", null), true);
    assert.equal(await service.reverseClaim("s1", "case-1", "r", null), false);
  });

  it("после отката повторное признание рассмотренным начисляет заново", async () => {
    const { service, operations } = build();
    await service.accrueForClaim(claim);
    await service.reverseClaim("s1", "case-1", "статус откачен", "u1");

    const again = await service.accrueForClaim(claim);

    assert.equal(again.status === "accrued" && again.created, true);
    assert.equal(operations.rows.length, 2, "отменённая запись остаётся в истории");
    assert.deepEqual(
      operations.rows.map((row) => [row.idempotencyKey, row.status]),
      [
        ["claim:case-1", "REVERSED"],
        ["claim:case-1:2", "POSTED"],
      ],
    );
  });

  it("действующее начисление у дела одно: повтор после повторного начисления ничего не создаёт", async () => {
    const { service, operations } = build();
    await service.accrueForClaim(claim);
    await service.reverseClaim("s1", "case-1", "r", null);
    await service.accrueForClaim(claim);
    const duplicate = await service.accrueForClaim(claim);

    assert.equal(duplicate.status === "accrued" && duplicate.created, false);
    assert.equal(operations.rows.filter((row) => row.status === "POSTED").length, 1);
  });

  it("второй откат отменяет действующее начисление, а не уже отменённое", async () => {
    const { service, operations } = build();
    await service.accrueForClaim(claim);
    await service.reverseClaim("s1", "case-1", "r", null);
    await service.accrueForClaim(claim);

    assert.equal(await service.reverseClaim("s1", "case-1", "r", null), true);
    assert.equal(operations.rows.every((row) => row.status === "REVERSED"), true);
    assert.equal(await service.reverseClaim("s1", "case-1", "r", null), false);
  });

  it("откат несуществующего начисления не ошибка", async () => {
    const { service } = build();

    assert.equal(await service.reverseClaim("s1", "нет-такого", "r", null), false);
  });
});

describe("Реабилитация и УДО ( §12, §13, §16)", () => {
  it("применяет процент организации из настроек и сохраняет его в операции", async () => {
    const { service, operations } = build({ percent: 20 });

    await service.accrueForRehabilitation({
      serverId: "s1",
      rehabilitationId: "r1",
      memberId: "m1",
      amount: 10_000_000,
      occurredAt: now,
    });

    const row = operations.rows[0]!;
    assert.equal(row.amountOrganization, 2_000_000);
    assert.equal(row.amountEmployee, 8_000_000);
    assert.equal(row.organizationPercent, 20, "применённый процент фиксируется в операции");
  });

  it("изменение процента не трогает проведённые операции", async () => {
    const operations = new FakeOperations();
    let percent = 20;
    const service = new EconomyService({
      operations: operations as never,
      settings: { get: async () => ({ organizationPercent: percent, currency: "USD" }) },
      prices: { current: async () => null },
      logger: silentLogger,
    });

    await service.accrueForRehabilitation({
      serverId: "s1", rehabilitationId: "r1", memberId: "m1", amount: 1_000_000, occurredAt: now,
    });

    percent = 50;

    await service.accrueForRehabilitation({
      serverId: "s1", rehabilitationId: "r2", memberId: "m1", amount: 1_000_000, occurredAt: now,
    });

    assert.equal(operations.rows[0]?.organizationPercent, 20);
    assert.equal(operations.rows[0]?.amountOrganization, 200_000);
    assert.equal(operations.rows[1]?.organizationPercent, 50);
    assert.equal(operations.rows[1]?.amountOrganization, 500_000);
  });

  it("без настройки берётся процент по умолчанию", async () => {
    const { service, operations } = build();

    await service.accrueForRehabilitation({
      serverId: "s1", rehabilitationId: "r1", memberId: "m1", amount: 1_000_000, occurredAt: now,
    });

    assert.equal(operations.rows[0]?.organizationPercent, 20);
  });

  it("повторная обработка одной заявки не начисляет дважды", async () => {
    const { service, operations } = build({ percent: 20 });
    const input = { serverId: "s1", rehabilitationId: "r1", memberId: "m1", amount: 500_000, occurredAt: now };

    await service.accrueForRehabilitation(input);
    const repeat = await service.accrueForRehabilitation(input);

    assert.equal(operations.rows.length, 1);
    assert.equal(repeat.created, false);
  });

  it("УДО и реабилитация с одинаковым id не сталкиваются ключами", async () => {
    const { service, operations } = build({ percent: 20 });

    await service.accrueForRehabilitation({
      serverId: "s1", rehabilitationId: "x", memberId: "m1", amount: 100, occurredAt: now,
    });
    await service.accrueForParole({
      serverId: "s1", paroleId: "x", memberId: "m1", amount: 100, occurredAt: now,
    });

    assert.equal(operations.rows.length, 2);
    assert.deepEqual(operations.rows.map((r) => r.type), ["LEGAL_REHABILITATION", "PAROLE"]);
  });
});

describe("Премии ( §20)", () => {
  it("премия не делится с организацией", async () => {
    const { service, operations } = build({ percent: 20 });

    await service.accrueBonusShare({
      serverId: "s1", payoutId: "p1", memberId: "m1", amount: 4_000_000,
      comment: null, createdById: "u1", occurredAt: now,
    });

    assert.equal(operations.rows[0]?.amountOrganization, 0);
    assert.equal(operations.rows[0]?.amountEmployee, 4_000_000);
  });

  it("повторное подтверждение выдачи не начисляет премию дважды", async () => {
    const { service, operations } = build();
    const share = {
      serverId: "s1", payoutId: "p1", memberId: "m1", amount: 1000,
      comment: null, createdById: "u1", occurredAt: now,
    };

    await service.accrueBonusShare(share);
    await service.accrueBonusShare(share);

    assert.equal(operations.rows.length, 1);
  });

  it("разные сотрудники одной выдачи получают свои операции", async () => {
    const { service, operations } = build();
    const base = { serverId: "s1", payoutId: "p1", comment: null, createdById: "u1", occurredAt: now };

    await service.accrueBonusShare({ ...base, memberId: "m1", amount: 1000 });
    await service.accrueBonusShare({ ...base, memberId: "m2", amount: 2000 });

    assert.equal(operations.rows.length, 2);
  });
});

describe("Проверка распределения премии ( §20)", () => {
  const shares = (...amounts: Cents[]) =>
    amounts.map((amount, index) => ({ memberId: `m${index}`, amount }));

  it("пример из задания сходится", () => {
    const result = validateBonusDistribution(10_000_000, shares(4_000_000, 3_500_000, 2_500_000));

    assert.deepEqual(result, { ok: true });
  });

  it("нераспределённый остаток — ошибка", () => {
    const result = validateBonusDistribution(10_000_000, shares(4_000_000, 3_000_000));

    assert.equal(result.ok, false);
    assert.match(result.ok === false ? result.reason : "", /не весь фонд/);
  });

  it("перерасход фонда — ошибка", () => {
    const result = validateBonusDistribution(1000, shares(600, 600));

    assert.equal(result.ok, false);
    assert.match(result.ok === false ? result.reason : "", /больше, чем размер фонда/);
  });

  it("сотрудник дважды в одном распределении — ошибка", () => {
    const result = validateBonusDistribution(1000, [
      { memberId: "m1", amount: 500 },
      { memberId: "m1", amount: 500 },
    ]);

    assert.equal(result.ok, false);
    assert.match(result.ok === false ? result.reason : "", /дважды/);
  });

  it("нулевые и отрицательные доли отклоняются", () => {
    assert.equal(validateBonusDistribution(1000, shares(1000, 0)).ok, false);
    assert.equal(validateBonusDistribution(1000, shares(1500, -500)).ok, false);
  });

  it("пустое распределение и нулевой фонд отклоняются", () => {
    assert.equal(validateBonusDistribution(1000, []).ok, false);
    assert.equal(validateBonusDistribution(0, shares(0)).ok, false);
  });

  it("остаток можно перенести на следующую неделю", () => {
    assert.deepEqual(
      validateBonusDistribution(10_000_000, shares(4_000_000, 3_000_000), { allowRemainder: true }),
      { ok: true },
    );
  });

  it("перенос остатка не разрешает перерасход фонда", () => {
    const result = validateBonusDistribution(1000, shares(600, 600), { allowRemainder: true });
    assert.equal(result.ok, false);
    assert.match(result.ok === false ? result.reason : "", /больше, чем размер фонда/);
  });
});

describe("Предлагаемый фонд премий", () => {
  it("складывает долю судебной власти и остаток", () => {
    assert.equal(suggestedBonusFund(8_000_000, 3_000_000), 11_000_000);
  });

  it("округляет до целой единицы валюты", () => {
    assert.equal(suggestedBonusFund(8_000_050, 0), 8_000_100);
  });

  it("без остатка равен доле судебной власти", () => {
    assert.equal(suggestedBonusFund(4_500_000, 0), 4_500_000);
  });
});

describe("Решение по смене статуса ( §18)", () => {
  it("переход в «Рассмотрено» начисляет", () => {
    assert.equal(claimAccrualDecision("ACCEPTED", "RESOLVED"), "accrue");
    assert.equal(claimAccrualDecision(null, "RESOLVED"), "accrue");
    assert.equal(claimAccrualDecision("NEUTRAL", "RESOLVED"), "accrue");
  });

  it("«На рассмотрении» дохода не приносит", () => {
    assert.equal(claimAccrualDecision("NEUTRAL", "ACCEPTED"), "none");
    assert.equal(claimAccrualDecision(null, "ACCEPTED"), "none");
  });

  it("откат из «Рассмотрено» отменяет начисление", () => {
    assert.equal(claimAccrualDecision("RESOLVED", "ACCEPTED"), "reverse");
    assert.equal(claimAccrualDecision("RESOLVED", "REJECTED"), "reverse");
    assert.equal(claimAccrualDecision("RESOLVED", null), "reverse");
  });

  it("повторное выставление того же вида ничего не меняет", () => {
    assert.equal(claimAccrualDecision("RESOLVED", "RESOLVED"), "none");
    assert.equal(claimAccrualDecision("ACCEPTED", "ACCEPTED"), "none");
    assert.equal(claimAccrualDecision(null, null), "none");
  });

  it("отказ в принятии дохода не приносит", () => {
    assert.equal(claimAccrualDecision("ACCEPTED", "REJECTED"), "none");
  });
});
