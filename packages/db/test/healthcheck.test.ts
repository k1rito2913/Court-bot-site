import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { judgeHeartbeat } from "../src/healthcheck";

describe("healthcheck контейнеров по сигналу «я жив» (F-22)", () => {
  const options = { service: "worker", maxAgeSeconds: 90, host: "abc123" };
  const row = { instance: "abc123:7", age: 12, stopped: false, details: {} };

  it("свежий сигнал своего контейнера — здоров", () => {
    assert.equal(judgeHeartbeat(row, options).healthy, true);
  });

  it("нет строки, устарела, чужой экземпляр, остановлен — нездоров", () => {
    assert.equal(judgeHeartbeat(undefined, options).healthy, false);
    assert.equal(judgeHeartbeat({ ...row, age: 200 }, options).healthy, false);
    assert.equal(judgeHeartbeat({ ...row, instance: "other:7" }, options).healthy, false);
    assert.equal(judgeHeartbeat({ ...row, stopped: true }, options).healthy, false);
  });

  it("бот без подключения к Discord — нездоров", () => {
    assert.equal(judgeHeartbeat({ ...row, details: { ready: false } }, { ...options, service: "bot" }).healthy, false);
    assert.equal(judgeHeartbeat({ ...row, details: { ready: true } }, { ...options, service: "bot" }).healthy, true);
  });
});
