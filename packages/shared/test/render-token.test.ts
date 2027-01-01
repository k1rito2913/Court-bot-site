import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { renderSecretFrom, signRenderToken, verifyRenderSignature } from "../src/render-token";
import { parseDiscordIdList } from "../src/rules";

describe("подпись ссылок рендера — одна для панели и сайта (F-15)", () => {
  const secret = "s".repeat(40);

  it("подписанное одной стороной проверяется другой, чужое и просроченное — нет", () => {
    const token = signRenderToken(secret, "preview", "internal");
    assert.equal(verifyRenderSignature(secret, "preview", "internal", token), true);
    assert.equal(verifyRenderSignature(secret, "preview", "other", token), false);
    assert.equal(verifyRenderSignature(secret, "document", "internal", token), false);
    assert.equal(verifyRenderSignature("x".repeat(40), "preview", "internal", token), false);
    assert.equal(verifyRenderSignature(secret, "preview", "internal", signRenderToken(secret, "preview", "internal", -1)), false);
    assert.equal(verifyRenderSignature("", "preview", "internal", token), false);
  });

  it("ключ — RENDER_SECRET, иначе SESSION_SECRET", () => {
    assert.equal(renderSecretFrom({ RENDER_SECRET: "r", SESSION_SECRET: "s" }), "r");
    assert.equal(renderSecretFrom({ SESSION_SECRET: "s" }), "s");
    assert.equal(renderSecretFrom({}), "");
  });
});

describe("список Discord ID разработчиков", () => {
  it("запятая, точка с запятой, пробел; без повторов и мусора", () => {
    assert.deepEqual(parseDiscordIdList("111111111111111111;222222222222222222"), ["111111111111111111", "222222222222222222"]);
    assert.deepEqual(parseDiscordIdList(" 111111111111111111 , 111111111111111111 abc"), ["111111111111111111"]);
    assert.deepEqual(parseDiscordIdList(undefined), []);
  });
});
