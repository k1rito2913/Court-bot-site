import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { canDecide, isOpen } from "../src/services/approval.service";

describe("Право подтверждать окончательные решения", () => {
  const supervisors = ["111111111111111111", "222222222222222222"];

  it("роль ПВС даёт право нажать кнопку", () => {
    assert.ok(canDecide(["999999999999999999", "111111111111111111"], supervisors));
  });

  it("посторонний с другими ролями нажать не может", () => {
    assert.equal(canDecide(["999999999999999999"], supervisors), false);
  });

  it("пока роли не настроены, кнопка не работает ни у кого", () => {
    assert.equal(canDecide(["111111111111111111"], []), false);
  });

  it("решённая заявка больше не открыта", () => {
    assert.ok(isOpen({ state: "PENDING" }));
    assert.equal(isOpen({ state: "APPROVED" }), false);
    assert.equal(isOpen({ state: "CANCELLED" }), false);
  });
});
