import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createRateLimiter } from "../src/middleware/rate-limit";
import { createRefusalThrottle } from "../src/server";

describe("Ограничение частоты запросов", () => {
  it("пропускает до предела и сообщает, сколько ждать", () => {
    const allow = createRateLimiter();
    const now = 1_000_000;
    for (let i = 0; i < 3; i++) assert.equal(allow("auth:1.1.1.1", 3, 60_000, now), 0);
    assert.ok(allow("auth:1.1.1.1", 3, 60_000, now) > 0);
    assert.equal(allow("auth:1.1.1.1", 3, 60_000, now + 60_001), 0, "новое окно");
  });

  it("поток новых адресов не сбрасывает счётчик того, кто уже упёрся в предел", () => {
    const allow = createRateLimiter(100);
    const now = 2_000_000;
    for (let i = 0; i < 5; i++) allow("auth:attacker", 3, 60_000, now);
    assert.ok(allow("auth:attacker", 3, 60_000, now) > 0);
    for (let i = 0; i < 50; i++) allow(`auth:new-${i}`, 3, 60_000, now);
    assert.ok(allow("auth:attacker", 3, 60_000, now) > 0, "счётчик сохранился");
  });
});

describe("Журнал ожидаемых отказов", () => {
  it("одинаковый отказ пишется раз в окно, повторы считаются", () => {
    const throttle = createRefusalThrottle(60_000);
    assert.deepEqual(throttle("u|GET /x|403", 0), { write: true, repeated: 0 });
    assert.deepEqual(throttle("u|GET /x|403", 1_000), { write: false, repeated: 0 });
    assert.deepEqual(throttle("u|GET /x|403", 2_000), { write: false, repeated: 0 });
    assert.deepEqual(throttle("u|GET /x|403", 61_000), { write: true, repeated: 2 });
    assert.deepEqual(throttle("u|GET /y|403", 61_000), { write: true, repeated: 0 }, "другой маршрут — свой счётчик");
  });

  it("число ключей ограничено", () => {
    const throttle = createRefusalThrottle(60_000, 10);
    for (let i = 0; i < 100; i++) throttle(`k${i}`, 0);
    assert.equal(throttle("k99", 1).write, false);
  });
});
