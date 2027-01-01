import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { api, setup, type Fixture } from "./helpers";

let f: Fixture;
before(async () => { f = await setup("profile"); });
after(async () => { await f?.cleanup(); });

const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>';
const form = (name: string, type: string, data: string | Buffer) => {
  const body = new FormData();
  body.append("file", new Blob([typeof data === "string" ? data : new Uint8Array(data)], { type }), name);
  return body;
};

const setHonorable = (userId: string, honorable: boolean) =>
  f.db.query('INSERT INTO site."Profile" ("userId", "honorable", "updatedAt") VALUES ($1, $2, now()) ON CONFLICT ("userId") DO UPDATE SET "honorable" = $2, "updatedAt" = now()', [userId, honorable]);

describe("подпись и статус «Достопочтенный» перенесены в веб-панель («Состав»)", () => {
  it("загрузки и удаления подписи на сайте нет", async () => {
    assert.equal((await api(f.judgeA, "POST", "/api/profile/signature", form("sign.png", "image/png", png))).status, 404);
    assert.equal((await api(f.judgeA, "DELETE", "/api/profile/signature")).status, 404);
  });

  it("статус на сайте не присваивается и не снимается — ни лидером, ни судьёй", async () => {
    assert.equal((await api(f.judgeA, "PATCH", "/api/roster", { userId: f.judgeB.userId, honorable: true })).status, 403);
    assert.equal((await api(f.leader, "PATCH", "/api/roster", { userId: f.judgeB.userId, honorable: true })).status, 400);
    assert.equal((await api(f.leader, "PATCH", "/api/roster", { userId: f.judgeB.userId, honorable: false })).status, 400);
    const roster = await api<{ userId: string; honorable: boolean }[]>(f.judgeA, "GET", "/api/roster");
    assert.equal(roster.body.find((r) => r.userId === f.judgeB.userId)?.honorable, false);
  });

  it("подпись и статус, заданные в панели, сайт показывает", async () => {
    const id = crypto.randomUUID();
    await f.db.query('INSERT INTO site."UserSignature" ("id", "userId", "title", "mimeType", "data", "hash") VALUES ($1, $2, $3, $4, $5, $6)', [
      id,
      f.judgeA.userId,
      "Подпись",
      "image/png",
      png.toString("base64"),
      crypto.createHash("sha256").update(png).digest("hex"),
    ]);
    await f.db.query('INSERT INTO site."Profile" ("userId", "signatureImage", "updatedAt") VALUES ($1, $2, now()) ON CONFLICT ("userId") DO UPDATE SET "signatureImage" = $2, "updatedAt" = now()', [f.judgeA.userId, `/api/signatures/${id}`]);
    try {
      const me = await api<{ user: { signatureImage: string | null } }>(f.judgeA, "GET", "/api/auth/me");
      assert.equal(me.body.user.signatureImage, `/api/signatures/${id}`);
      assert.equal((await api(f.judgeA, "GET", `/api/signatures/${id}`)).status, 200);
      await setHonorable(f.judgeB.userId, true);
      const roster = await api<{ userId: string; honorable: boolean; signatureImage: string | null }[]>(f.judgeA, "GET", "/api/roster");
      assert.equal(roster.body.find((r) => r.userId === f.judgeB.userId)?.honorable, true);
      assert.equal(roster.body.find((r) => r.userId === f.judgeA.userId)?.signatureImage, `/api/signatures/${id}`);
    } finally {
      await setHonorable(f.judgeB.userId, false);
      await f.db.query('UPDATE site."Profile" SET "signatureImage" = NULL WHERE "userId" = $1', [f.judgeA.userId]);
      await f.db.query('DELETE FROM site."UserSignature" WHERE "id" = $1', [id]);
    }
  });
});

describe("печать Достопочтенного", () => {
  it("свою золотую печать ставит только Достопочтенный; загрузка печати статус не выдаёт", async () => {
    await setHonorable(f.judgeB.userId, true);
    assert.equal((await api(f.judgeA, "POST", "/api/profile/seal", form("seal.png", "image/png", png))).status, 403);
    assert.equal((await api(f.leader, "POST", "/api/profile/seal", form("seal.png", "image/png", png))).status, 403);
    const up = await api<{ honorableSeal: string }>(f.judgeB, "POST", "/api/profile/seal", form("seal.png", "image/png", png));
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.match(up.body.honorableSeal, /^\/api\/uploads\/honorable-seals\//);
    assert.equal((await api(f.judgeB, "POST", "/api/profile/seal", form("seal.svg", "image/svg+xml", svg))).status, 400);
    assert.equal((await api(f.judgeB, "DELETE", "/api/profile/seal")).status, 200);
    const me = await api<{ user: { honorable: boolean; honorableSeal: string | null } }>(f.judgeB, "GET", "/api/auth/me");
    assert.deepEqual([me.body.user.honorable, me.body.user.honorableSeal], [true, null]);
  });

  it("статус снят — право ставить печать пропадает", async () => {
    await setHonorable(f.judgeB.userId, false);
    assert.equal((await api(f.judgeB, "POST", "/api/profile/seal", form("seal.png", "image/png", png))).status, 403);
  });
});

describe("уведомления и прочее из прежнего «Кабинета» убраны", () => {
  it("API уведомлений нет; настройки профиля — только автор и должность в акте", async () => {
    assert.equal((await api(f.judgeA, "GET", "/api/notifications")).status, 404);
    const saved = await api<Record<string, unknown>>(f.judgeA, "PATCH", "/api/profile", { signerName: "Судья Тестов", signerPosition: "Судья" });
    assert.equal(saved.status, 200);
    assert.deepEqual(Object.keys(saved.body).sort(), ["signerName", "signerPosition"]);
  });
});
