import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { api, setup, type Fixture } from "./helpers";

let f: Fixture;
before(async () => {
  f = await setup("people");
});
after(async () => {
  await f?.cleanup();
});

type Card = { id: string; name: string; passport: string; discordUserId: string | null; discordName: string };
type Page<T> = { items: T[]; total: number };

const unique = (prefix: string) => `${prefix} ${Date.now()}-${Math.floor(Math.random() * 1000)}`;

async function cleanupPerson(id: string) {
  await f.db.query('DELETE FROM site."Person" WHERE "id" = $1', [id]);
}

describe("досье: паспорт и Discord", () => {
  it("заводит карточку с паспортом и Discord и находит её поиском", async () => {
    const name = unique("Джон Тестов");
    const passport = `PS-${Date.now()}`;
    const created = await api<Card>(f.judgeA, "POST", "/api/people", {
      name,
      passport,
      discordUserId: "123456789012345678",
      discordName: "tester",
      note: "Свидетель по делу",
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.passport, passport);
    assert.equal(created.body.discordUserId, "123456789012345678");

    const byPassport = await api<Page<Card>>(f.judgeA, "GET", `/api/people?q=${encodeURIComponent(passport)}`);
    assert.equal(byPassport.status, 200);
    assert.ok(byPassport.body.items.some((p) => p.id === created.body.id), "карточка ищется по номеру паспорта");

    await cleanupPerson(created.body.id);
  });

  it("проверяет данные на сервере: без имени и с чужим форматом Discord — 400", async () => {
    assert.equal((await api(f.judgeA, "POST", "/api/people", { name: "  " })).status, 400);
    assert.equal((await api(f.judgeA, "POST", "/api/people", { name: unique("Кто-то"), discordUserId: "не-id" })).status, 400);
  });

  it("одно лицо — одна карточка: одновременное заведение не задваивает досье", async () => {
    const name = unique("Двойник");
    const results = await Promise.all(Array.from({ length: 4 }, () => api<Card>(f.judgeA, "POST", "/api/people", { name })));
    const created = results.filter((r) => r.status === 201);
    assert.equal(created.length, 1, JSON.stringify(results.map((r) => r.status)));
    assert.ok(results.filter((r) => r.status !== 201).every((r) => r.status === 409));
    await cleanupPerson(created[0].body.id);
  });

  it("досье закрыто для тех, кого нет в составе", async () => {
    assert.equal((await api(null, "GET", "/api/people")).status, 401);
    assert.equal((await api(f.outsider, "GET", "/api/people")).status, 403);
    assert.equal((await api(f.outsider, "POST", "/api/people", { name: unique("Чужой") })).status, 403);
  });
});

describe("досье: удаление — только лидер и заместитель лидера", () => {
  it("судья удалить не может ни кнопкой, ни запросом; лидер удаляет", async () => {
    const created = await api<Card>(f.judgeA, "POST", "/api/people", { name: unique("На удаление") });
    assert.equal(created.status, 201);
    assert.equal((await api(f.judgeA, "DELETE", `/api/people?id=${created.body.id}`)).status, 403);
    assert.equal((await api(f.outsider, "DELETE", `/api/people?id=${created.body.id}`)).status, 403);
    assert.equal((await api(null, "DELETE", `/api/people?id=${created.body.id}`)).status, 401);
    assert.equal((await api(f.leader, "DELETE", `/api/people?id=${created.body.id}`)).status, 200);
    const left = await f.db.query('SELECT count(*)::int AS n FROM site."Person" WHERE id = $1', [created.body.id]);
    assert.equal(left.rows[0].n, 0);
    assert.equal((await api(f.leader, "DELETE", `/api/people?id=${created.body.id}`)).status, 404);
  });
});

describe("сессии: отзыв", () => {
  it("после выхода прежняя сессия не даёт доступа", async () => {
    const actor = f.judgeB;
    assert.equal((await api(actor, "GET", "/api/auth/me")).status, 200);
    assert.equal((await api(actor, "POST", "/api/auth/logout")).status, 200);
    assert.equal((await api(actor, "GET", "/api/auth/me")).status, 401);
    assert.equal((await api(actor, "GET", "/api/documents")).status, 401);
  });
});
