import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { SESSION_COOKIE } from "../../lib/session-cookie";
import { BASE_URL, actContent, api, insertAct, setup, type Fixture } from "./helpers";

let f: Fixture;
before(async () => {
  f = await setup("docs");
});
after(async () => {
  await f?.cleanup();
});

type Doc = { id: string; version: number; documentCode: string | null; title: string; content: string; voidedAt: string | null; canEdit?: boolean };

describe("акты: оформление из закладки, отдельной страницы «Оформить акт» нет", () => {
  it("POST /api/documents оформляет акт и пишет это в журнал действий", async () => {
    const res = await api<{ id: string }>(f.judgeA, "POST", "/api/documents", { title: "Новый акт", content: actContent("Новый акт", `N-${Date.now()}`) });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const logged = await f.db.query('SELECT 1 FROM admin.audit_logs WHERE action = $1 AND entity_id = $2', ["SITE_DOCUMENT_CREATED", res.body.id]);
    assert.equal(logged.rowCount, 1, "оформление акта — в журнале действий");
  });

  it("страница нового акта без documentId ведёт в раздел актов", async () => {
    const res = await fetch(`${BASE_URL}/docflow/create`, { headers: { cookie: `${SESSION_COOKIE}=${f.judgeA.token}` }, redirect: "manual" });
    assert.ok([303, 307, 308].includes(res.status), `status ${res.status}`);
    assert.match(res.headers.get("location") || "", /\/docflow$/);
  });
});

describe("акты: чтение и правка существующих", () => {
  it("автор открывает и правит свой акт", async () => {
    const doc = await insertAct(f, f.judgeA);
    const got = await api<Doc>(f.judgeA, "GET", `/api/documents/${doc.id}`);
    assert.equal(got.status, 200);
    assert.equal(got.body.canEdit, true);
    const saved = await api<Doc>(f.judgeA, "PATCH", `/api/documents/${doc.id}`, { version: 1, content: actContent("Решение суда", "DC-2", "Новый текст") });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.version, 2);
    assert.equal(saved.body.documentCode, "DC-2");
  });

  it("правка акта пишется в журнал разработчика одной записью и без текста акта", async () => {
    const doc = await insertAct(f, f.judgeA);
    const secret = "Текст, которого не должно быть в журнале";
    assert.equal((await api(f.judgeA, "PATCH", `/api/documents/${doc.id}`, { version: 1, content: actContent("Правка", "DC-3", secret) })).status, 200);
    assert.equal((await api(f.judgeA, "PATCH", `/api/documents/${doc.id}`, { version: 2, title: "Новое название" })).status, 200);

    const logged = await f.db.query("SELECT before, after FROM admin.audit_logs WHERE action = $1 AND entity_id = $2", ["SITE_DOCUMENT_UPDATED", doc.id]);
    assert.equal(logged.rowCount, 1, "частые сохранения собираются в одну запись");
    assert.equal(logged.rows[0].before.version, 1);
    assert.equal(logged.rows[0].after.version, 3);
    assert.equal(logged.rows[0].after.title, "Новое название");
    assert.doesNotMatch(JSON.stringify(logged.rows[0]), new RegExp(secret));
  });

  it("сохранение без изменений не пишется в журнал", async () => {
    const doc = await insertAct(f, f.judgeA);
    assert.equal((await api(f.judgeA, "PATCH", `/api/documents/${doc.id}`, { version: 1 })).status, 200);
    const logged = await f.db.query("SELECT 1 FROM admin.audit_logs WHERE action = $1 AND entity_id = $2", ["SITE_DOCUMENT_UPDATED", doc.id]);
    assert.equal(logged.rowCount, 0);
  });

  it("чужой акт открывается только для чтения, а правка чужого не раскрывается (404); вне состава — 403", async () => {
    const doc = await insertAct(f, f.judgeA);
    const read = await api<Doc>(f.judgeB, "GET", `/api/documents/${doc.id}`);
    assert.equal(read.status, 200);
    assert.equal(read.body.canEdit, false);
    assert.equal((await api(f.judgeB, "PATCH", `/api/documents/${doc.id}`, { version: 1, title: "Взлом" })).status, 404);
    assert.equal((await api(f.outsider, "GET", "/api/documents")).status, 403);
    assert.equal((await api(null, "GET", `/api/documents/${doc.id}`)).status, 401);
  });

  it("устаревшая версия не затирает новую правку", async () => {
    const doc = await insertAct(f, f.judgeA);
    assert.equal((await api(f.judgeA, "PATCH", `/api/documents/${doc.id}`, { version: 1, content: actContent("A", "A", "Окно A") })).status, 200);
    const stale = await api<{ code: string }>(f.judgeA, "PATCH", `/api/documents/${doc.id}`, { version: 1, content: actContent("B", "B", "Окно B") });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, "VERSION_CONFLICT");
  });

  it("аннулирует только руководство; аннулированный акт не правится и не удаляется", async () => {
    const doc = await insertAct(f, f.judgeA);
    assert.equal((await api(f.judgeA, "POST", `/api/documents/${doc.id}/void`, {})).status, 403);
    assert.equal((await api(f.leader, "POST", `/api/documents/${doc.id}/void`, { reason: "тест" })).status, 200);
    assert.equal((await api(f.leader, "POST", `/api/documents/${doc.id}/void`, { reason: "ещё" })).status, 409);
    assert.equal((await api(f.judgeA, "PATCH", `/api/documents/${doc.id}`, { version: 2, title: "После" })).status, 409);
    assert.equal((await api(f.leader, "DELETE", `/api/documents/${doc.id}`)).status, 409);
  });

  it("акт удаляет только руководство — автор свой акт не удаляет", async () => {
    const doc = await insertAct(f, f.judgeA, "Свой", "OWN");
    assert.equal((await api(f.judgeA, "DELETE", `/api/documents/${doc.id}`)).status, 403);
    assert.equal((await api(f.leader, "DELETE", `/api/documents/${doc.id}`)).status, 200);
    assert.equal((await api(f.judgeA, "GET", `/api/documents/${doc.id}`)).status, 404);
  });
});

describe("реестр", () => {
  it("показывает акты и ордера; ищет по коду акта", async () => {
    const act = await insertAct(f, f.judgeA, "Акт реестра", `REG-${Date.now()}`);
    const warrant = await api<{ id: string }>(f.judgeA, "POST", "/api/warrants", { number: `REG-W-${Date.now()}`, subject: "Реестровый", type: "AS", reason: "тест" });
    assert.equal(warrant.status, 201, JSON.stringify(warrant.body));
    const all = await api<{ items: { id: string; kind: string }[] }>(f.judgeA, "GET", "/api/registry?pageSize=100");
    assert.ok(all.body.items.some((r) => r.kind === "act" && r.id === act.id));
    assert.ok(all.body.items.some((r) => r.kind === "warrant" && r.id === warrant.body.id));
    const found = await api<{ items: { id: string }[] }>(f.judgeA, "GET", `/api/registry?kind=acts&q=${encodeURIComponent(act.documentCode)}`);
    assert.deepEqual(found.body.items.map((r) => r.id), [act.id]);
  });
});
