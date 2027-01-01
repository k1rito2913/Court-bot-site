import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  DEFAULT_KPI_WEIGHTS,
  calculateKpi,
  normalizeWeights,
  rankByKpi,
  type KpiInput,
} from "../src/services/kpi.service";

const example: KpiInput = {
  totalClaims: 40,
  judgeClaims: 10,
  accepted: 7,
  returned: 3,
  rejected: 0,
  averageDays: 45,
  normDays: 60,
};

const close = (actual: number | null, expected: number, precision = 1e-9) => {
  assert.notEqual(actual, null);
  assert.ok(
    Math.abs((actual as number) - expected) < precision,
    `ожидалось ${expected}, получено ${actual}`,
  );
};

describe("KPI: базовые метрики", () => {
  it("воспроизводит пример из положения: 0.754", () => {
    const result = calculateKpi(example, DEFAULT_KPI_WEIGHTS);

    close(result.load, 0.25);
    close(result.accept, 0.7);
    close(result.time, 1.33);

    close(result.value, 0.754);
    assert.equal(result.percent, 75.4);
    assert.equal(result.reason, null);
  });

  it("срок короче норматива даёт больше единицы, длиннее — меньше", () => {
    assert.ok(calculateKpi({ ...example, averageDays: 30 }).time! > 1);
    assert.ok(calculateKpi({ ...example, averageDays: 90 }).time! < 1);
    close(calculateKpi({ ...example, averageDays: 60 }).time, 1);
  });
});

describe("KPI: защита от ошибок ( §25)", () => {
  it("нет исков в системе — «нет данных», а не деление на ноль", () => {
    const result = calculateKpi({ ...example, totalClaims: 0, judgeClaims: 0 });

    assert.equal(result.value, null);
    assert.equal(result.percent, null);
    assert.equal(result.reason, "no-claims-in-period");
  });

  it("судье ничего не назначено — «нет данных»", () => {
    const result = calculateKpi({ ...example, judgeClaims: 0, accepted: 0 });

    assert.equal(result.value, null);
    assert.equal(result.reason, "no-claims-for-judge");
  });

  it("средний срок равен нулю — «нет данных»", () => {
    const result = calculateKpi({ ...example, averageDays: 0 });

    assert.equal(result.value, null);
    assert.equal(result.reason, "no-resolution-time");
  });

  it("нормативный срок равен нулю — «нет данных»", () => {
    assert.equal(calculateKpi({ ...example, normDays: 0 }).reason, "no-resolution-time");
  });

  it("мусор во входных данных не превращается в NaN или Infinity", () => {
    const broken = calculateKpi({
      ...example,
      accepted: Number.NaN,
      averageDays: Number.POSITIVE_INFINITY,
    });

    assert.equal(broken.reason, "no-resolution-time");
    assert.equal(broken.value, null);

    const partial = calculateKpi({ ...example, accepted: Number.NaN });
    assert.ok(Number.isFinite(partial.value!), `получено ${partial.value}`);
    close(partial.accept, 0);
  });

  it("отрицательные счётчики считаются нулём, а не ломают расчёт", () => {
    const result = calculateKpi({ ...example, accepted: -5 });

    close(result.accept, 0);
    assert.ok(Number.isFinite(result.value!));
  });
});

describe("KPI: весовые коэффициенты ( §23)", () => {
  it("веса по умолчанию — 30 / 40 / 30", () => {
    assert.deepEqual(DEFAULT_KPI_WEIGHTS, { load: 0.3, accept: 0.4, time: 0.3 });
  });

  it("сумма, не равная единице, нормализуется", () => {
    const weights = normalizeWeights({ load: 3, accept: 4, time: 3 });

    close(weights.load, 0.3);
    close(weights.accept, 0.4);
    close(weights.time, 0.3);
    close(weights.load + weights.accept + weights.time, 1);
  });

  it("нормализованные веса дают тот же результат, что и доли", () => {
    const scaled = calculateKpi(example, { load: 30, accept: 40, time: 30 });

    close(scaled.value, 0.754);
  });

  it("испорченные веса откатываются к значениям по умолчанию", () => {
    for (const broken of [
      { load: 0, accept: 0, time: 0 },
      { load: -1, accept: 2, time: 0 },
      { load: Number.NaN, accept: 0.4, time: 0.3 },
      null,
    ]) {
      assert.deepEqual(normalizeWeights(broken), DEFAULT_KPI_WEIGHTS);
    }
  });

  it("изменение весов меняет итог", () => {
    const timeHeavy = calculateKpi(example, { load: 0, accept: 0, time: 1 });

    close(timeHeavy.value, 1.33);
  });
});

describe("Рейтинг сотрудников ( §26)", () => {
  const row = (memberId: string, displayName: string, input: KpiInput | null) => ({
    memberId,
    displayName,
    kpi: input
      ? calculateKpi(input)
      : calculateKpi({ ...example, totalClaims: 0, judgeClaims: 0 }),
  });

  it("сортирует по убыванию KPI и нумерует места", () => {
    const ranked = rankByKpi([
      row("b", "Пётр Петров", { ...example, accepted: 8 }),
      row("a", "Иван Иванов", { ...example, accepted: 9 }),
      row("c", "Алексей Смирнов", example),
    ]);

    assert.deepEqual(
      ranked.map((r) => [r.rank, r.memberId]),
      [
        [1, "a"],
        [2, "b"],
        [3, "c"],
      ],
    );
  });

  it("сотрудники без данных уходят в конец и остаются без места", () => {
    const ranked = rankByKpi([
      row("nodata", "Без данных", null),
      row("a", "Иван Иванов", example),
    ]);

    assert.equal(ranked[0]?.memberId, "a");
    assert.equal(ranked[0]?.rank, 1);
    assert.equal(ranked[1]?.memberId, "nodata");
    assert.equal(ranked[1]?.rank, null);
  });

  it("при равном KPI порядок задаётся именем и не прыгает", () => {
    const first = rankByKpi([row("b", "Яков", example), row("a", "Анна", example)]);
    const second = rankByKpi([row("a", "Анна", example), row("b", "Яков", example)]);

    assert.deepEqual(
      first.map((r) => r.memberId),
      second.map((r) => r.memberId),
    );
    assert.equal(first[0]?.displayName, "Анна");
  });
});

describe("Потолок своевременности", () => {
  const withAverage = (averageDays: number) =>
    calculateKpi(
      { totalClaims: 3, judgeClaims: 3, accepted: 3, returned: 0, rejected: 0, averageDays, normDays: 60 },
      DEFAULT_KPI_WEIGHTS,
    );

  it("не улетает вверх на делах, закрытых за часы", () => {
    assert.equal(withAverage(0.665).time, 2);
    assert.equal(withAverage(0.665).value, 1.3, "все коэффициенты в максимуме — 130%");
  });

  it("расчёт из положения в потолок укладывается и не меняется", () => {
    const result = calculateKpi(
      { totalClaims: 40, judgeClaims: 10, accepted: 7, returned: 3, rejected: 0, averageDays: 45, normDays: 60 },
      DEFAULT_KPI_WEIGHTS,
    );

    assert.equal(result.time, 1.33);
    assert.equal(result.value, 0.754);
  });

  it("отставание от норматива потолком не прикрывается", () => {
    assert.equal(withAverage(120).time, 0.5);
  });
});
