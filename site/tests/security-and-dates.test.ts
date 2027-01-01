import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isUniqueViolation } from "../lib/api";
import { allowRequest, clientKey } from "../lib/rate-limit";
import { DEFAULT_NEXT_PATH, safeNextPath } from "../lib/safe-url";
import { looksLikeSessionToken } from "../lib/session-cookie";
import { COURT_TIMEZONE, parseCourtDateTime } from "../lib/timezone";

describe("open redirect: адрес возврата после входа", () => {
  it("пропускает пути этого сайта вместе с параметрами", () => {
    assert.equal(safeNextPath("/cases/123?tab=docs"), "/cases/123?tab=docs");
    assert.equal(safeNextPath("/registry"), "/registry");
  });

  it("не уводит на чужой сайт", () => {
    for (const bad of [
      "https://evil.example/phish",
      "//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "javascript:alert(1)",
      "http:/evil.example",
      " //evil.example",
      "/cases\nSet-Cookie: x=1",
    ]) {
      assert.equal(safeNextPath(bad), DEFAULT_NEXT_PATH, `пропущен адрес ${JSON.stringify(bad)}`);
    }
  });

  it("не возвращает на вход и в OAuth — без петли", () => {
    assert.equal(safeNextPath("/auth/login?next=/cases"), DEFAULT_NEXT_PATH);
    assert.equal(safeNextPath("/api/auth/discord?next=//evil"), DEFAULT_NEXT_PATH);
  });

  it("пустое и слишком длинное значение — адрес по умолчанию", () => {
    assert.equal(safeNextPath(""), DEFAULT_NEXT_PATH);
    assert.equal(safeNextPath(null), DEFAULT_NEXT_PATH);
    assert.equal(safeNextPath(`/${"a".repeat(600)}`), DEFAULT_NEXT_PATH);
  });
});

describe("общая сессия с веб-панелью", () => {
  it("proxy пропускает только значения, похожие на токен сессии", () => {
    assert.equal(looksLikeSessionToken("a".repeat(43)), true);
    assert.equal(looksLikeSessionToken(""), false);
    assert.equal(looksLikeSessionToken("abc"), false);
    assert.equal(looksLikeSessionToken("x.y.z-подпись"), false);
  });
});

describe("ограничение частоты", () => {
  it("пропускает запросы в пределах лимита и останавливает лишние", () => {
    const key = `test:${Math.random()}`;
    for (let i = 0; i < 3; i += 1) assert.equal(allowRequest(key, 3, 60_000).ok, true);
    const blocked = allowRequest(key, 3, 60_000);
    assert.equal(blocked.ok, false);
    assert.ok(blocked.retryAfter > 0);
  });
});

describe("конфликт уникальности", () => {
  it("P2002 распознаётся, остальные ошибки — нет", () => {
    assert.equal(isUniqueViolation({ code: "P2002" }), true);
    assert.equal(isUniqueViolation({ code: "P2025" }), false);
    assert.equal(isUniqueViolation(new Error("x")), false);
    assert.equal(isUniqueViolation(null), false);
  });
});

describe("даты: единый пояс — Москва", () => {
  it("поле datetime-local читается как московское время, а не как пояс сервера", () => {
    assert.equal(COURT_TIMEZONE, "Europe/Moscow");
    assert.equal(parseCourtDateTime("2026-09-20T18:30")?.toISOString(), "2026-09-20T15:30:00.000Z");
  });

  it("строка с явным поясом принимается как есть, мусор — нет", () => {
    assert.equal(parseCourtDateTime("2026-09-20T18:30:00Z")?.toISOString(), "2026-09-20T18:30:00.000Z");
    assert.equal(parseCourtDateTime("2026-09-20T18:30:00+03:00")?.toISOString(), "2026-09-20T15:30:00.000Z");
    assert.equal(parseCourtDateTime("завтра вечером"), null);
    assert.equal(parseCourtDateTime("2026-09-20 18:30"), null);
  });
});

describe("адрес клиента для лимитов (SEC-13)", () => {
  const request = (forwarded?: string) => new Request("http://site.test/api/x", { headers: forwarded ? { "x-forwarded-for": forwarded } : {} });

  it("берёт адрес, который дописал свой прокси, а не присланный клиентом", () => {
    delete process.env.SITE_TRUSTED_PROXY_HOPS;
    assert.equal(clientKey(request("6.6.6.6, 203.0.113.9")), "203.0.113.9");
    assert.equal(clientKey(request("1.1.1.1, 2.2.2.2, 203.0.113.9")), "203.0.113.9");
    assert.equal(clientKey(request("203.0.113.9")), "203.0.113.9");
  });

  it("подмена первого адреса не даёт нового ключа", () => {
    delete process.env.SITE_TRUSTED_PROXY_HOPS;
    assert.equal(clientKey(request("10.0.0.1, 203.0.113.9")), clientKey(request("10.0.0.2, 203.0.113.9")));
  });

  it("два своих прокси — второй адрес с конца; без прокси заголовкам не верим", () => {
    process.env.SITE_TRUSTED_PROXY_HOPS = "2";
    assert.equal(clientKey(request("6.6.6.6, 203.0.113.9, 10.0.0.5")), "203.0.113.9");
    process.env.SITE_TRUSTED_PROXY_HOPS = "0";
    assert.equal(clientKey(request("6.6.6.6")), "direct");
    delete process.env.SITE_TRUSTED_PROXY_HOPS;
    assert.equal(clientKey(request()), "unknown");
  });
});
