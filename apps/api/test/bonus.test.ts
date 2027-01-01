import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { bonusTransferAmount } from "../src/routes/economy.routes";

describe("Сумма премии к переводу", () => {
  it("делит на ставку, а не умножает", () => {
    assert.equal(bonusTransferAmount(1_000_000), 970_900);
    assert.ok(bonusTransferAmount(1_000_000) < 1_000_000, "перевод меньше премии");
  });

  it("округляет до целой единицы валюты", () => {
    for (const cents of [1_000_000, 500_000, 123_456, 777]) {
      assert.equal(bonusTransferAmount(cents) % 100, 0, String(cents));
    }
  });

  it("ноль остаётся нулём", () => {
    assert.equal(bonusTransferAmount(0), 0);
  });
});
