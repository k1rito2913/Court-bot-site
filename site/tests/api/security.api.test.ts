import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { SESSION_COOKIE } from "../../lib/session-cookie";
import { BASE_URL, api, openSession, setup, type Fixture } from "./helpers";

let f: Fixture;
before(async () => { f = await setup("security"); });
after(async () => { await f?.cleanup(); });

describe("безопасность и доступность разделов", () => {
  it("разделы, которые остались, открываются судье; заседания назначаются на сайте", async () => {
    for (const path of ["/cases", "/docket", "/docflow", "/warrants", "/people", "/registry"]) {
      assert.equal((await api(f.judgeA, "GET", path)).status, 200, path);
    }
    const hearing = await api(f.judgeA, "PUT", `/api/cases/${f.caseId}/hearing`, {});
    assert.notEqual(hearing.status, 404, JSON.stringify(hearing.body));
  });

  it("CSP: строгая политика для API; страницы — с nonce и без 'unsafe-inline'", async () => {
    const apiRes = await fetch(`${BASE_URL}/api/health`);
    assert.match(apiRes.headers.get("content-security-policy") || "", /default-src 'none'/);
    assert.equal(apiRes.headers.get("cache-control"), "no-store");
    const page = await fetch(`${BASE_URL}/auth/login`);
    const csp = page.headers.get("content-security-policy") || "";
    assert.match(csp, /frame-ancestors 'none'/);
    const directive = (name: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? "";
    assert.doesNotMatch(directive("script-src"), /unsafe-inline/);
    assert.doesNotMatch(directive("style-src"), /unsafe-inline/);
    assert.doesNotMatch(csp.replace(/style-src-attr 'unsafe-inline'/, ""), /unsafe-inline/);
    assert.doesNotMatch(csp, /\*/);
    assert.equal(page.headers.get("x-frame-options"), "DENY");
    const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
    assert.ok(nonce, csp);
    const html = await page.text();
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)].map((m) => m[1]);
    assert.ok(inline.length > 0);
    for (const attrs of inline) assert.match(attrs, new RegExp(`nonce="${nonce.replace(/[+/=]/g, "\\$&")}"`), attrs);
    const again = (await fetch(`${BASE_URL}/auth/login`)).headers.get("content-security-policy") || "";
    assert.notEqual(again.match(/'nonce-([^']+)'/)?.[1], nonce);
  });

  it("proxy: /api/*.png и /api/*.js — это API, а не статика: без входа 401, со входом — обработчик", async () => {
    for (const path of ["/api/uploads/honorable-seals/x.png", "/api/uploads/x.js", "/api/signatures/abc.png", "/api/people.js"]) {
      const anon = await fetch(`${BASE_URL}${path}`, { redirect: "manual" });
      assert.equal(anon.status, 401, `${path}: ${anon.status}`);
      assert.match(anon.headers.get("content-type") || "", /json/);
    }
    assert.equal((await api(f.judgeA, "GET", "/api/uploads/honorable-seals/nope.png")).status, 404);
    assert.equal((await fetch(`${BASE_URL}/favicon.ico`)).status, 200);
    assert.equal((await api(f.judgeA, "GET", "/api/people")).status, 200);
  });

  it("health: в production — 404 (ручка только для разработки)", async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    assert.equal(res.status, process.env.NODE_ENV === "production" ? 404 : 200);
  });

  it("verify удалён: страницы и API проверки нет", async () => {
    assert.equal((await api(f.judgeA, "GET", "/verify")).status, 404);
    const api404 = await api(f.judgeA, "GET", "/api/public/verify?code=X");
    assert.equal(api404.status, 404);
    const anon = await fetch(`${BASE_URL}/verify`, { redirect: "manual" });
    assert.equal(anon.status, 307);
  });

  it("open redirect: чужой адрес возврата заменяется на /cases", async () => {
    const res = await fetch(`${BASE_URL}/api/auth/discord?next=${encodeURIComponent("//evil.example/x")}`, { redirect: "manual" });
    const cookie = (res.headers.get("set-cookie") || "").match(/sa_oauth_state=([^;]+)/)?.[1] || "";
    const next = Buffer.from(cookie.split(".")[1] || "", "base64url").toString("utf8");
    assert.equal(next, "/cases");
    const login = await (await fetch(`${BASE_URL}/auth/login?next=${encodeURIComponent("https://evil.example")}`)).text();
    const href = login.match(/href="(\/api\/auth\/discord[^"]*)"/)?.[1] ?? "";
    assert.equal(href, "/api/auth/discord");
  });

  it("rate limit: частые попытки входа получают 429 с Retry-After", async () => {
    let limited: Response | null = null;
    for (let i = 0; i < 40 && !limited; i += 1) {
      const res = await fetch(`${BASE_URL}/api/auth/discord`, { headers: { "x-forwarded-for": "203.0.113.77" }, redirect: "manual" });
      if (res.status === 429) limited = res;
    }
    assert.ok(limited, "лимит не сработал");
    assert.ok(Number(limited!.headers.get("retry-after")) > 0);
  });

  it("аудит: критичные действия сайта попадают в журнал бота", async () => {
    const person = await api<{ id: string }>(f.judgeA, "POST", "/api/people", { name: `Аудит ${Date.now()}`, passport: "SECRET-777" });
    assert.equal(person.status, 201);
    const rows = await f.db.query("SELECT action, entity, entity_id, after FROM audit_logs WHERE actor_id = $1 AND action = 'SITE_PERSON_CREATED'", [f.judgeA.userId]);
    assert.equal(rows.rowCount, 1);
    assert.equal(rows.rows[0].entity_id, person.body.id);
    assert.doesNotMatch(JSON.stringify(rows.rows[0].after), /SECRET-777/);
    await f.db.query('DELETE FROM site."Person" WHERE id = $1', [person.body.id]);
  });

  it("общая сессия с панелью: выход удаляет запись sessions; мёртвая cookie снимается без петли", async () => {
    const token = await openSession(f.db, f.judgeB.userId);
    const actor = { ...f.judgeB, token };
    assert.equal((await api(actor, "GET", "/api/auth/me")).status, 200);
    assert.equal((await api(actor, "POST", "/api/auth/logout")).status, 200);
    const left = await f.db.query("SELECT count(*)::int AS n FROM sessions WHERE token_hash = encode(sha256($1::bytea), 'hex')", [token]);
    assert.equal(left.rows[0].n, 0, "запись сессии удалена — панель по этой cookie тоже не пустит");

    const page = await fetch(`${BASE_URL}/cases`, { headers: { cookie: `${SESSION_COOKIE}=${token}` }, redirect: "manual" });
    const expired = page.status === 307 ? page.headers.get("location") || "" : (await page.text()).match(/\/api\/auth\/session-expired/)?.[0] || "";
    assert.match(expired, /\/api\/auth\/session-expired/);
    const cleared = await fetch(`${BASE_URL}/api/auth/session-expired`, { headers: { cookie: `${SESSION_COOKIE}=${token}` }, redirect: "manual" });
    assert.equal(cleared.status, 307);
    assert.match(cleared.headers.get("location") || "", /\/auth\/login$/);
    assert.match(cleared.headers.get("set-cookie") || "", new RegExp(`${SESSION_COOKIE}=;`));
    const login = await fetch(`${BASE_URL}/auth/login`, { headers: { cookie: `${SESSION_COOKIE}=${token}` }, redirect: "manual" });
    assert.equal(login.status, 200);
  });
});
