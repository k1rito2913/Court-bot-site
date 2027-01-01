import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { SLOW_REQUEST_MS, classifyRequest, type RequestFacts } from "../src/tech-log";
import { buildJournalQuery, redactSecrets } from "../src/tech-journal";

const facts = (patch: Partial<RequestFacts>): RequestFacts => ({
  method: "GET",
  route: "/api/servers/:serverId/cases",
  status: 200,
  durationMs: 20,
  signedIn: true,
  errorJournaled: false,
  ...patch,
});

describe("технический журнал: какие запросы записываются", () => {
  it("успешные и быстрые запросы не пишутся", () => {
    assert.equal(classifyRequest(facts({})), null);
    assert.equal(classifyRequest(facts({ method: "POST" })), null);
  });

  it("служебные маршруты не пишутся даже при сбое", () => {
    assert.equal(classifyRequest(facts({ route: "/api/health", status: 500 })), null);
    assert.equal(classifyRequest(facts({ route: "/api/logs/client", status: 429 })), null);
  });

  it("выход и завершение сессий попадают в раздел входа", () => {
    const event = classifyRequest(facts({ method: "POST", route: "/api/auth/logout", signedIn: false }));
    assert.deepEqual(event, { level: "info", message: "Выход из панели", auth: true });
  });

  it("ошибка сервера пишется один раз", () => {
    assert.equal(classifyRequest(facts({ status: 500, errorJournaled: true })), null);
    assert.equal(classifyRequest(facts({ status: 503 }))?.level, "error");
  });

  it("отказ без входа — предупреждение, чтение без входа не шумит", () => {
    assert.equal(classifyRequest(facts({ method: "POST", status: 403, signedIn: false }))?.level, "warn");
    assert.equal(classifyRequest(facts({ status: 401, signedIn: false })), null);
    assert.equal(classifyRequest(facts({ method: "POST", route: "/api/auth/discord", status: 400, signedIn: false })), null);
  });

  it("лимит запросов и медленный ответ — предупреждения", () => {
    assert.equal(classifyRequest(facts({ status: 429 }))?.message, "Превышен лимит запросов");
    assert.equal(classifyRequest(facts({ durationMs: SLOW_REQUEST_MS }))?.message, "Медленный запрос");
  });
});

describe("технический журнал: запрос к базе", () => {
  it("значения фильтров передаются только параметрами", () => {
    const evil = "'; DROP TABLE audit_logs; --";
    const built = buildJournalQuery({ id: evil, order: "desc", page: 1, perPage: 50 });
    assert.ok(!built.list.includes("DROP TABLE"));
    assert.ok(built.listParams.includes(evil.toLowerCase()));
  });

  it("сортировка и страница применяются к списку, но не к подсчёту", () => {
    const built = buildJournalQuery({ status: "error", order: "asc", page: 3, perPage: 20 });
    assert.match(built.list, /ORDER BY j\."createdAt" ASC/);
    assert.deepEqual(built.listParams, ["error", 20, 40]);
    assert.deepEqual(built.countParams, ["error"]);
  });
});

describe("технический журнал: секреты", () => {
  it("скрывает секретные поля на любой глубине", () => {
    const clean = redactSecrets({ a: { accessToken: "x", list: [{ webhookUrl: "y", password: "z" }] }, name: "Иван" });
    assert.deepEqual(clean, { a: { accessToken: "[скрыто]", list: [{ webhookUrl: "[скрыто]", password: "[скрыто]" }] }, name: "Иван" });
  });

  it("скрывает адрес вебхука внутри текста", () => {
    const text = redactSecrets("Отправка на https://discord.com/api/webhooks/123/abc не удалась");
    assert.equal(text, "Отправка на [скрыто] не удалась");
  });
});
