import { strict as assert } from "node:assert";
import { beforeEach, describe, it } from "node:test";
import { loadEnv, requireEnv, resetEnvCache } from "../src/env";

const base = (): NodeJS.ProcessEnv => ({
  DISCORD_BOT_TOKEN: "token",
  DISCORD_CLIENT_ID: "123",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
});

describe("loadEnv", () => {
  beforeEach(() => resetEnvCache());

  it("пустая строка трактуется как «не задано», а не как ошибка", () => {
    const env = loadEnv({ ...base(), SESSION_SECRET: "", RENDER_SECRET: "", CORS_ORIGINS: "" });
    assert.equal(env.SESSION_SECRET, undefined);
    assert.equal(env.RENDER_SECRET, undefined);
    assert.deepEqual(env.corsOrigins, []);
  });

  it("заполненный, но некорректный ключ отвергается", () => {
    assert.throws(
      () => loadEnv({ ...base(), SESSION_SECRET: "короткий" }),
      /SESSION_SECRET/,
    );
  });

  it("ID разработчиков — через запятую, точку с запятой или пробел (F-15)", () => {
    const env = loadEnv({ ...base(), SYSTEM_ADMIN_DISCORD_IDS: "111111111111111111;222222222222222222 333333333333333333,не-id" });
    assert.deepEqual(env.systemAdminDiscordIds, ["111111111111111111", "222222222222222222", "333333333333333333"]);
  });

  it("API по умолчанию слушает только петлю (F-20)", () => {
    assert.equal(loadEnv(base()).API_HOST, "127.0.0.1");
    resetEnvCache();
    assert.equal(loadEnv({ ...base(), API_HOST: "" }).API_HOST, "127.0.0.1");
    resetEnvCache();
    assert.equal(loadEnv({ ...base(), API_HOST: "0.0.0.0" }).API_HOST, "0.0.0.0");
  });

  it("удалённые переменные (ENCRYPTION_KEY, PARSER_HTTP_TIMEOUT_MS) в старом .env не мешают старту", () => {
    assert.doesNotThrow(() => loadEnv({ ...base(), ENCRYPTION_KEY: "не-hex", PARSER_HTTP_TIMEOUT_MS: "abc" }));
  });

  it("отсутствие обязательной переменной ломает старт", () => {
    const { DISCORD_BOT_TOKEN: _omit, ...rest } = base();
    assert.throws(() => loadEnv(rest), /DISCORD_BOT_TOKEN/);
  });

  it("значения секретов не попадают в текст ошибки", () => {
    try {
      loadEnv({ ...base(), SESSION_SECRET: "секретное-значение" });
      assert.fail("ожидалась ошибка");
    } catch (err) {
      assert.ok(!(err as Error).message.includes("секретное-значение"));
    }
  });
});

describe("requireEnv — требования конкретного процесса", () => {
  beforeEach(() => resetEnvCache());

  it("бот и воркер стартуют без секретов веб-панели", () => {
    const env = loadEnv({ ...base(), SESSION_SECRET: "" });
    assert.doesNotThrow(() => requireEnv(env, "bot"));
    assert.doesNotThrow(() => requireEnv(env, "worker"));
  });

  it("api без SESSION_SECRET не поднимается", () => {
    const env = loadEnv(base());
    assert.throws(() => requireEnv(env, "api"), /SESSION_SECRET/);
  });
});
