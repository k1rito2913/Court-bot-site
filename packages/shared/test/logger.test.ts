import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createLogger } from "../src/logger";

describe("createLogger", () => {
  it("поднимается в режиме читаемого вывода", () => {
    assert.doesNotThrow(() => createLogger({ name: "test", pretty: true }));
  });

  it("поднимается без него", () => {
    assert.doesNotThrow(() => createLogger({ name: "test", pretty: false }));
  });

  it("вырезает секреты из логов, в том числе вложенные (F-27)", () => {
    const lines: string[] = [];
    const logger = createLogger({ name: "test", pretty: false }, { write: (line: string) => void lines.push(line) });

    logger.info(
      {
        token: "t0",
        access_token: "a0",
        RENDER_SECRET: "r0",
        DISCORD_CLIENT_SECRET: "c0",
        headers: { authorization: "Bot h0", "x-render-key": "k0" },
        err: { config: { headers: { authorization: "Bearer h1", cookie: "court_session=s1" } }, response: { access_token: "a1" } },
        a: { b: { token: "t2" } },
        env: { SESSION_SECRET: "s2", DATABASE_URL: "postgresql://u:p@h/db" },
        keep: "видно",
      },
      "проверка",
    );

    const out = lines.join("");
    for (const secret of ["t0", "a0", "r0", "c0", "Bot h0", "k0", "Bearer h1", "court_session=s1", "a1", "t2", "s2", "postgresql://"]) {
      assert.ok(!out.includes(secret), `в логе остался секрет: ${secret}`);
    }
    assert.ok(out.includes("видно"));
    assert.ok(out.includes("[redacted]"));
  });
});
