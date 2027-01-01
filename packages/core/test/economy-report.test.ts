import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  buildEconomyReport,
  customPeriod,
  resolvePeriod,
  type ReportableOperation,
} from "../src/services/economy-report.service";

const MSK = 180;

const op = (over: Partial<ReportableOperation> = {}): ReportableOperation => ({
  type: "CLAIM",
  status: "POSTED",
  memberId: "m1",
  amountTotal: 1000,
  amountOrganization: 0,
  amountEmployee: 1000,
  occurredAt: new Date("2026-09-13T10:00:00Z"),
  ...over,
});

describe("Границы периода ( §25)", () => {
  const now = new Date("2026-09-13T10:00:00Z");

  it("сутки начинаются в полночь по часовому поясу сервера", () => {
    const period = resolvePeriod("today", now, MSK);

    assert.equal(period.from.toISOString(), "2026-09-12T21:00:00.000Z");
    assert.equal(period.to.toISOString(), "2026-09-13T21:00:00.000Z");
  });

  it("верхняя граница ровно совпадает с нижней границей следующего периода", () => {
    const today = resolvePeriod("today", now, MSK);
    const tomorrow = resolvePeriod("today", new Date(now.getTime() + 86_400_000), MSK);

    assert.equal(today.to.getTime(), tomorrow.from.getTime());
  });

  it("неделя начинается с понедельника", () => {
    const period = resolvePeriod("week", now, MSK);

    assert.equal(period.from.toISOString(), "2026-09-06T21:00:00.000Z");
    assert.equal(period.to.toISOString(), "2026-09-13T21:00:00.000Z");
  });

  it("понедельник попадает в свою неделю, а не в предыдущую", () => {
    const monday = new Date("2026-09-07T09:00:00Z");
    const period = resolvePeriod("week", monday, MSK);

    assert.ok(period.from.getTime() <= monday.getTime());
    assert.ok(period.to.getTime() > monday.getTime());
  });

  it("месяц — от первого числа до первого числа следующего", () => {
    const period = resolvePeriod("month", now, MSK);

    assert.equal(period.from.toISOString(), "2026-08-31T21:00:00.000Z");
    assert.equal(period.to.toISOString(), "2026-09-30T21:00:00.000Z");
  });

  it("декабрь переходит в январь следующего года", () => {
    const period = resolvePeriod("month", new Date("2026-12-20T10:00:00Z"), 0);

    assert.equal(period.to.toISOString(), "2027-01-01T00:00:00.000Z");
  });

  it("без смещения границы считаются по UTC", () => {
    const period = resolvePeriod("today", now, 0);

    assert.equal(period.from.toISOString(), "2026-09-13T00:00:00.000Z");
  });

  it("перевёрнутый произвольный диапазон разворачивается", () => {
    const period = customPeriod(new Date("2026-09-20T00:00:00Z"), new Date("2026-09-01T00:00:00Z"));

    assert.equal(period.from.toISOString(), "2026-09-01T00:00:00.000Z");
    assert.equal(period.to.toISOString(), "2026-09-20T00:00:00.000Z");
  });
});

describe("Финансовая сводка ( §15)", () => {
  const period = customPeriod(new Date("2026-09-01T00:00:00Z"), new Date("2026-10-01T00:00:00Z"));

  it("разносит доход по источникам", () => {
    const report = buildEconomyReport(
      [
        op({ type: "CLAIM", amountTotal: 1_000_000, amountEmployee: 1_000_000 }),
        op({ type: "LEGAL_REHABILITATION", amountTotal: 10_000_000, amountOrganization: 2_000_000, amountEmployee: 8_000_000 }),
        op({ type: "PAROLE", amountTotal: 500_000, amountOrganization: 100_000, amountEmployee: 400_000 }),
      ],
      period,
    );

    assert.equal(report.byType.CLAIM.amount, 1_000_000);
    assert.equal(report.byType.LEGAL_REHABILITATION.amount, 10_000_000);
    assert.equal(report.byType.PAROLE.amount, 500_000);
    assert.equal(report.totalIncome, 11_500_000);
    assert.equal(report.organizationIncome, 2_100_000);
    assert.equal(report.operations, 3);
  });

  it("отменённые операции не учитываются нигде", () => {
    const report = buildEconomyReport(
      [op({ amountTotal: 1000 }), op({ status: "REVERSED", amountTotal: 9999 })],
      period,
    );

    assert.equal(report.totalIncome, 1000);
    assert.equal(report.operations, 1);
    assert.equal(report.byType.CLAIM.operations, 1);
  });

  it("операции вне периода отсекаются по обеим границам", () => {
    const report = buildEconomyReport(
      [
        op({ occurredAt: new Date("2026-08-31T23:59:59Z") }),
        op({ occurredAt: new Date("2026-09-01T00:00:00Z") }),
        op({ occurredAt: new Date("2026-09-30T23:59:59Z") }),
        op({ occurredAt: new Date("2026-10-01T00:00:00Z") }),
      ],
      period,
    );

    assert.equal(report.operations, 2, "нижняя граница включающая, верхняя — нет");
  });

  it("премия не входит ни в общий доход, ни в доход сотрудника — считается отдельно", () => {
    const report = buildEconomyReport(
      [
        op({ type: "CLAIM", amountTotal: 1000, amountEmployee: 1000 }),
        op({ type: "BONUS", amountTotal: 5000, amountOrganization: 0, amountEmployee: 5000 }),
      ],
      period,
    );

    assert.equal(report.totalIncome, 1000);
    assert.equal(report.byType.BONUS.amount, 5000);
    assert.equal(report.employees[0]?.income, 1000);
    assert.equal(report.employees[0]?.bonus, 5000);
    assert.equal(report.employeeIncome, 1000);
    assert.equal(report.bonusPaid, 5000);
  });

  it("средний доход при пустой выборке — ноль, а не NaN", () => {
    const report = buildEconomyReport([], period);

    assert.equal(report.operations, 0);
    assert.equal(report.averageOperation, 0);
    assert.equal(report.totalIncome, 0);
    assert.ok(Number.isFinite(report.averageOperation));
    assert.deepEqual(report.employees, []);
  });

  it("считает средний доход на операцию", () => {
    const report = buildEconomyReport(
      [op({ amountTotal: 1000 }), op({ amountTotal: 2000 })],
      period,
    );

    assert.equal(report.averageOperation, 1500);
  });

  it("все типы присутствуют в разбивке даже с нулями", () => {
    const report = buildEconomyReport([], period);

    for (const type of ["LEGAL_REHABILITATION", "PAROLE", "CLAIM", "BONUS", "ADJUSTMENT"] as const) {
      assert.equal(report.byType[type].amount, 0, `${type} отсутствует в разбивке`);
    }
  });
});

describe("Доход сотрудников ( §15, §26)", () => {
  const period = customPeriod(new Date("2026-09-01T00:00:00Z"), new Date("2026-10-01T00:00:00Z"));

  it("сортирует по убыванию дохода", () => {
    const report = buildEconomyReport(
      [
        op({ memberId: "m1", amountEmployee: 1000 }),
        op({ memberId: "m2", amountEmployee: 5000 }),
        op({ memberId: "m3", amountEmployee: 3000 }),
      ],
      period,
    );

    assert.deepEqual(report.employees.map((e) => e.memberId), ["m2", "m3", "m1"]);
  });

  it("суммирует несколько операций одного сотрудника и разносит по типам", () => {
    const report = buildEconomyReport(
      [
        op({ memberId: "m1", type: "CLAIM", amountEmployee: 1000 }),
        op({ memberId: "m1", type: "PAROLE", amountEmployee: 2000 }),
        op({ memberId: "m1", type: "CLAIM", amountEmployee: 500 }),
      ],
      period,
    );

    const employee = report.employees[0]!;
    assert.equal(employee.income, 3500);
    assert.equal(employee.operations, 3);
    assert.equal(employee.byType.CLAIM, 1500);
    assert.equal(employee.byType.PAROLE, 2000);
  });

  it("операции без сотрудника в разбивку по людям не попадают", () => {
    const report = buildEconomyReport(
      [op({ memberId: null, amountTotal: 1000, amountOrganization: 1000, amountEmployee: 0 })],
      period,
    );

    assert.deepEqual(report.employees, []);
    assert.equal(report.totalIncome, 1000);
    assert.equal(report.organizationIncome, 1000);
  });
});
