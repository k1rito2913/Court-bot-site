import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { api, setup, type Fixture } from "./helpers";

let f: Fixture;
before(async () => {
  f = await setup("warrants");
});
after(async () => {
  await f?.cleanup();
});

type Warrant = { id: string; number: string; status: string; reason: string; caseId: string | null; caseTitle: string | null; expiresAt: string | null; issuerSignature: string | null };

let seq = 0;
const nextNumber = () => `T-${Date.now().toString(36).toUpperCase()}-${++seq}`;

async function issue(actor = f.judgeA, extra: Record<string, unknown> = {}) {
  const res = await api<Warrant>(actor, "POST", "/api/warrants", { number: nextNumber(), subject: "John Doe", type: "SA", reason: "ст. 5 УК", ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

describe("ордера: создание, чтение, изменение", () => {
  it("создаёт, открывает и меняет ордер", async () => {
    const w = await issue(f.judgeA, { number: "  sa-sc-0042-x " });
    assert.equal(w.number, "SA-SC-0042-X");
    const got = await api<Warrant & { canManage: boolean }>(f.judgeA, "GET", `/api/warrants/${w.id}`);
    assert.equal(got.status, 200);
    assert.equal(got.body.canManage, true);
    const patched = await api<Warrant>(f.judgeA, "PATCH", "/api/warrants", { id: w.id, reason: "уточнено" });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.reason, "уточнено");
  });

  it("автор и должность на бланке — те, что вписал судья; пусто — из профиля, выдавший не меняется", async () => {
    const own = await issue(f.judgeA, { issuedBy: "  Kirito   Polarized ", issuerPosition: "Верховный судья" });
    const got = await api<{ issuedBy: string; issuerPosition: string; issuedById: string; canManage: boolean }>(f.judgeA, "GET", `/api/warrants/${own.id}`);
    assert.deepEqual([got.body.issuedBy, got.body.issuerPosition], ["Kirito Polarized", "Верховный судья"]);
    assert.deepEqual([got.body.issuedById, got.body.canManage], [f.judgeA.userId, true]);
    const plain = await issue(f.judgeA);
    const def = await api<{ issuedBy: string }>(f.judgeA, "GET", `/api/warrants/${plain.id}`);
    assert.ok(def.body.issuedBy.length > 0);
    const roster = await api<{ userId: string; name: string }[]>(f.judgeA, "GET", "/api/roster");
    const colleague = roster.body.find((r) => r.userId === f.judgeB.userId)!;
    const other = await issue(f.judgeA, { issuedBy: colleague.name });
    assert.deepEqual([other.issuerSignature, (await api<{ issuedById: string }>(f.judgeA, "GET", `/api/warrants/${other.id}`)).body.issuedById], [null, f.judgeA.userId]);
    assert.equal((await api(f.judgeA, "POST", "/api/warrants", { number: nextNumber(), subject: "John Doe", issuedBy: "x".repeat(121) })).status, 400);
  });

  it("проверяет входные данные", async () => {
    assert.equal((await api(f.judgeA, "POST", "/api/warrants", { number: nextNumber(), subject: "" })).status, 400);
    assert.equal((await api(f.judgeA, "POST", "/api/warrants", { number: nextNumber(), subject: "x", caseId: "не-uuid" })).status, 400);
    assert.equal((await api(f.judgeA, "POST", "/api/warrants", { subject: "x" })).status, 400);
    assert.equal((await api(f.judgeA, "POST", "/api/warrants", { number: "   ", subject: "x" })).status, 400);
    assert.equal((await api(f.judgeA, "POST", "/api/warrants", { number: "<script>", subject: "x" })).status, 400);
    assert.equal((await api(f.judgeA, "POST", "/api/warrants", { number: "A".repeat(41), subject: "x" })).status, 400);
    const w = await issue();
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: w.id, status: "HACKED" })).status, 400);
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: w.id, extendHours: 100000 })).status, 400);
    assert.equal((await api(f.judgeA, "GET", "/api/warrants?status=HACKED")).status, 400);
  });

  it("номер уникален: повтор и одновременная выдача с одним номером — 409, а не 500", async () => {
    const number = nextNumber();
    await issue(f.judgeA, { number });
    assert.equal((await api(f.judgeA, "POST", "/api/warrants", { number: number.toLowerCase(), subject: "Повтор" })).status, 409);
    const same = nextNumber();
    const results = await Promise.all(Array.from({ length: 6 }, () => api<Warrant>(f.judgeA, "POST", "/api/warrants", { number: same, subject: "Parallel", type: "AR", location: "LS" })));
    assert.equal(results.filter((r) => r.status === 201).length, 1, JSON.stringify(results.map((r) => r.status)));
    assert.ok(results.filter((r) => r.status !== 201).every((r) => r.status === 409));
  });

  it("номер меняется правкой; занятый номер — 409", async () => {
    const a = await issue();
    const b = await issue();
    const renamed = await api<Warrant>(f.judgeA, "PATCH", "/api/warrants", { id: a.id, number: "RENAMED-" + seq });
    assert.equal(renamed.status, 200);
    assert.match(renamed.body.number, /^RENAMED-/);
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: b.id, number: renamed.body.number })).status, 409);
  });

  it("обращение выбирается при выдаче, меняется и снимается", async () => {
    const w = await issue(f.judgeA, { caseId: f.caseId });
    assert.equal(w.caseId, f.caseId);
    assert.ok(w.caseTitle);
    const got = await api<{ case: { id: string } | null }>(f.judgeA, "GET", `/api/warrants/${w.id}`);
    assert.equal(got.body.case?.id, f.caseId);
    const unlinked = await api<Warrant>(f.judgeA, "PATCH", "/api/warrants", { id: w.id, caseId: null });
    assert.equal(unlinked.body.caseId, null);
    const relinked = await api<Warrant>(f.judgeA, "PATCH", "/api/warrants", { id: w.id, caseId: f.caseId });
    assert.equal(relinked.body.caseId, f.caseId);
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: w.id, caseId: "00000000-0000-4000-8000-000000000000" })).status, 404);
  });

  it("подпись автора: без своей подписи — рукописный вариант, со своей — сохраняется; чужой подписью не подписать", async () => {
    await f.db.query('UPDATE site."Profile" SET "signatureImage" = NULL WHERE "userId" = $1', [f.judgeA.userId]);
    const handwritten = await api<Warrant>(f.judgeA, "POST", "/api/warrants", { number: nextNumber(), subject: "Без подписи", sign: true });
    assert.equal(handwritten.status, 201, JSON.stringify(handwritten.body));
    assert.equal(handwritten.body.issuerSignature, null);
    const url = "/api/signatures/00000000-0000-4000-8000-00000000abcd";
    await f.db.query('INSERT INTO site."Profile" ("userId", "signatureImage", "updatedAt") VALUES ($1, $2, now()) ON CONFLICT ("userId") DO UPDATE SET "signatureImage" = $2', [f.judgeA.userId, url]);
    const signed = await issue(f.judgeA, { sign: true, issuerSignature: "/api/signatures/подмена" });
    assert.equal(signed.issuerSignature, url);
    const got = await api<Warrant>(f.judgeA, "GET", `/api/warrants/${signed.id}`);
    assert.equal(got.body.issuerSignature, url);
    assert.equal((await api(f.leader, "PATCH", "/api/warrants", { id: signed.id, sign: true })).status, 403);
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: signed.id, sign: false })).status, 400);
    const logged = await f.db.query('SELECT 1 FROM admin.audit_logs WHERE action = $1 AND entity_id = $2', ["SITE_WARRANT_ISSUED", signed.id]);
    assert.equal(logged.rowCount, 1, "выдача ордера — в журнале действий");
  });
});

describe("ордера: права доступа", () => {
  it("без входа — 401, вне состава — 403", async () => {
    const w = await issue();
    assert.equal((await api(null, "GET", `/api/warrants/${w.id}`)).status, 401);
    assert.equal((await api(f.outsider, "GET", `/api/warrants/${w.id}`)).status, 403);
    assert.equal((await api(f.outsider, "PATCH", "/api/warrants", { id: w.id, status: "REVOKED" })).status, 403);
  });

  it("чужой ордер меняет только выдавший судья или руководство", async () => {
    const w = await issue(f.judgeA);
    assert.equal((await api(f.judgeB, "PATCH", "/api/warrants", { id: w.id, status: "REVOKED" })).status, 403);
    assert.equal((await api(f.judgeB, "PATCH", "/api/warrants", { id: w.id, reason: "подмена" })).status, 403);
    assert.equal((await api(f.leader, "PATCH", "/api/warrants", { id: w.id, reason: "руководство" })).status, 200);
    const revoked = await api<Warrant>(f.leader, "PATCH", "/api/warrants", { id: w.id, status: "REVOKED" });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.status, "REVOKED");
    const view = await api<{ canManage: boolean }>(f.leader, "GET", `/api/warrants/${w.id}`);
    assert.equal(view.body.canManage, true);
  });

  it("открытие просроченного ордера ничего не записывает: «Срок истёк» показывается, в базе — работа воркера", async () => {
    const w = await issue(f.judgeA);
    await f.db.query('UPDATE site."Warrant" SET "expiresAt" = $2::timestamp WHERE id = $1', [w.id, new Date(Date.now() - 3_600_000).toISOString().replace("Z", "")]);
    const got = await api<Warrant>(f.judgeA, "GET", `/api/warrants/${w.id}`);
    assert.equal(got.body.status, "EXPIRED");
    const stored = await f.db.query('SELECT status, version FROM site."Warrant" WHERE id = $1', [w.id]);
    assert.equal(stored.rows[0].status, "ACTIVE");
    assert.equal(stored.rows[0].version, 1);
  });
});

describe("ордера: статусы", () => {
  it("допустимые переходы проходят", async () => {
    const w = await issue();
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: w.id, status: "SUSPENDED" })).status, 200);
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: w.id, status: "ACTIVE" })).status, 200);
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: w.id, extendHours: 12 })).status, 200);
    const done = await api<Warrant>(f.judgeA, "PATCH", "/api/warrants", { id: w.id, status: "EXECUTED" });
    assert.equal(done.status, 200);
    assert.equal(done.body.status, "EXECUTED");
  });

  it("недопустимые переходы отклоняются сервером", async () => {
    const executed = await issue();
    await api(f.judgeA, "PATCH", "/api/warrants", { id: executed.id, status: "EXECUTED" });
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: executed.id, status: "ACTIVE" })).status, 409);
    assert.equal((await api(f.leader, "PATCH", "/api/warrants", { id: executed.id, status: "REVOKED" })).status, 409);
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: executed.id, extendHours: 5 })).status, 409);

    const revoked = await issue();
    await api(f.judgeA, "PATCH", "/api/warrants", { id: revoked.id, status: "REVOKED" });
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: revoked.id, status: "ACTIVE" })).status, 409);

    const suspended = await issue();
    await api(f.judgeA, "PATCH", "/api/warrants", { id: suspended.id, status: "SUSPENDED" });
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: suspended.id, status: "EXECUTED" })).status, 409);

    const active = await issue();
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: active.id, status: "EXPIRED" })).status, 409);

    const expired = await issue(f.judgeA, { expiresAt: new Date(Date.now() - 3_600_000).toISOString() });
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", { id: expired.id, status: "EXECUTED" })).status, 409);
  });

  it("повторное «Исполнен» не создаёт второй записи об изъятом", async () => {
    const w = await issue(f.judgeA, { caseId: f.caseId });
    const body = { id: w.id, status: "EXECUTED", seizedItems: "Пистолет", executedBy: "LSPD" };
    const results = await Promise.all([api(f.judgeA, "PATCH", "/api/warrants", body), api(f.judgeA, "PATCH", "/api/warrants", body)]);
    assert.ok(results.some((r) => r.status === 200));
    assert.equal((await api(f.judgeA, "PATCH", "/api/warrants", body)).status, 200, "повтор того же статуса — не ошибка");
    const seized = await f.db.query('SELECT count(*)::int AS n FROM site."EvidenceItem" WHERE "caseId" = $1 AND title = $2', [f.caseId, `Изъято по ${w.number}`]);
    assert.equal(seized.rows[0].n, 1);
  });
});
