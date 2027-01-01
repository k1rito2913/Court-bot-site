import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ApiError, api, calendarLink, publicUrl } from "../src/api/client";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(response: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return response();
  }) as typeof fetch;
  return calls;
}

describe("клиент API панели", () => {
  it("запрос идёт с cookie сессии; JSON-тело — с content-type", async () => {
    const calls = stubFetch(() => Response.json({ ok: true }));
    const result = await api.post<{ ok: boolean }>("/api/x", { a: 1 });
    assert.deepEqual(result, { ok: true });
    assert.equal(calls[0]!.init.credentials, "include");
    assert.equal(calls[0]!.init.method, "POST");
    assert.equal(calls[0]!.init.body, '{"a":1}');
    assert.deepEqual(calls[0]!.init.headers, { "content-type": "application/json" });
  });

  it("GET без тела — без content-type", async () => {
    const calls = stubFetch(() => Response.json([]));
    await api.get("/api/list");
    assert.deepEqual(calls[0]!.init.headers, {});
  });

  it("204 — пустой результат, а не ошибка разбора JSON", async () => {
    stubFetch(() => new Response(null, { status: 204 }));
    assert.equal(await api.del("/api/x/1"), undefined);
  });

  it("401 — ApiError UNAUTHORIZED без перехода на другую страницу", async () => {
    stubFetch(() => new Response("", { status: 401 }));
    await assert.rejects(api.get("/api/me"), (error: unknown) => error instanceof ApiError && error.status === 401 && error.code === "UNAUTHORIZED");
  });

  it("ошибка сервера — код и текст из единого формата ответа", async () => {
    stubFetch(() => Response.json({ error: "CONFLICT", message: "Статус уже изменён", details: { id: 1 } }, { status: 409 }));
    await assert.rejects(api.patch("/api/x", {}), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 409);
      assert.equal(error.code, "CONFLICT");
      assert.equal(error.message, "Статус уже изменён");
      assert.deepEqual(error.details, { id: 1 });
      return true;
    });
  });

  it("ответ об ошибке не JSON — понятный текст с кодом", async () => {
    stubFetch(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    await assert.rejects(api.get("/api/x"), (error: unknown) => error instanceof ApiError && error.code === "UNKNOWN" && error.message === "Ошибка 502");
  });
});

describe("публичные адреса", () => {
  it("страница на домене сайта, если он задан, иначе — на домене панели", () => {
    assert.equal(publicUrl("/report/abc", "https://court.example/"), "https://court.example/report/abc");
    assert.equal(publicUrl("/report/abc", null), "/report/abc");
  });

  it("календарь: свой адрес важнее сайта", () => {
    assert.equal(calendarLink("https://calendar.court.example", "https://court.example"), "https://calendar.court.example");
    assert.equal(calendarLink(null, "https://court.example"), "https://court.example/calendar");
    assert.equal(calendarLink(undefined), "/calendar");
  });
});
