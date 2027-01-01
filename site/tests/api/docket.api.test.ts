import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { api, setup, type Fixture } from "./helpers";

let f: Fixture;
const parserId = randomUUID();
const positionId = randomUUID();
before(async () => {
  f = await setup("docket");
  await f.db.query(`INSERT INTO parser_configs (id, server_id, name, instance, base_url, section_url, updated_at)
    VALUES ($1, $2, $3, 'Федеральный суд', 'https://forum.example', $4, now())`,
    [parserId, f.serverId, `Раздел ${parserId}`, `https://forum.example/${parserId}`]);
  await f.db.query(`UPDATE cases SET hearing_at = now() + interval '1 day', url = 'https://forum.example/test-next', parser_config_id = $2 WHERE id = $1`, [f.caseId, parserId]);
  await f.db.query(`UPDATE cases SET hearing_at = now() - interval '1 day', url = 'https://forum.example/test-past' WHERE id = $1`, [f.otherCaseId]);
  await f.db.query(`INSERT INTO site."Profile" ("userId", position, honorable, "updatedAt") VALUES ($1, 'Верховный судья', true, now())`, [f.judgeA.userId]);
  await f.db.query(`INSERT INTO positions (id, server_id, name, updated_at) VALUES ($1, $2, 'Федеральный судья', now())`, [positionId, f.serverId]);
  await f.db.query(`INSERT INTO position_members (id, position_id, member_id) VALUES ($1, $2, $3)`, [randomUUID(), positionId, f.judgeB.memberId]);
  await f.db.query(`INSERT INTO case_assignments (id, case_id, member_id, role, assigned_at)
    VALUES ($1, $2, $3, 'JUDGE', now() - interval '1 day'), ($4, $2, $5, 'SECRETARY', now())`,
    [randomUUID(), f.caseId, f.judgeB.memberId, randomUUID(), f.leader.memberId]);
});
after(async () => {
  if (!f) return;
  try {
    await f.db.query("DELETE FROM parser_configs WHERE id = $1", [parserId]);
    await f.db.query("DELETE FROM positions WHERE id = $1", [positionId]);
  } finally {
    await f.cleanup();
  }
});

type Person = { name: string; position: string; honorable: boolean };
type Row = { href: string | null; court: string; judges: Person[]; secretaries: Person[] };
type Schedule = { upcoming: Row[]; past: Row[] };

describe("Публичное расписание", () => {
  it("доступно без входа, а обращения остаются закрытыми", async () => {
    assert.equal((await api(null, "GET", "/docket")).status, 200);
    assert.equal((await api(null, "GET", "/api/cases?scope=all&hearings=1")).status, 401);
    assert.equal((await api(f.outsider, "GET", "/api/cases")).status, 403);
  });

  it("гость и пользователь вне состава получают только публичные ссылки и данные расписания", async () => {
    for (const actor of [null, f.outsider]) {
      const res = await api<Schedule>(actor, "GET", "/api/docket");
      assert.equal(res.status, 200);
      const next = res.body.upcoming.find((row) => row.href === "https://forum.example/test-next");
      assert.ok(next);
      assert.ok(res.body.past.some((row) => row.href === "https://forum.example/test-past"));
      assert.deepEqual(Object.keys(next).sort(), ["court", "hearingAt", "hearingPlaceLabel", "href", "judges", "secretaries", "status", "title"]);
      for (const person of [...next.judges, ...next.secretaries]) {
        assert.deepEqual(Object.keys(person).sort(), ["honorable", "name", "position"]);
      }
      assert.ok(!JSON.stringify(res.body).includes(f.caseId));
    }
  });

  it("отдаёт инстанцию и должности, ставит председательствующего первым и отделяет секретаря", async () => {
    const res = await api<Schedule>(null, "GET", "/api/docket");
    const next = res.body.upcoming.find((row) => row.href === "https://forum.example/test-next")!;
    assert.equal(next.court, "Федеральный суд");
    assert.deepEqual(next.judges.map((p) => [p.position, p.honorable]), [
      ["судья Верховного суда", true], ["Федеральный судья", false],
    ]);
    assert.match(next.judges[0]!.name, /^Judge A /);
    assert.equal(next.secretaries.length, 1);
    assert.match(next.secretaries[0]!.name, /^Leader /);
    const past = res.body.past.find((row) => row.href === "https://forum.example/test-past")!;
    assert.equal(past.judges.length, 1);
    assert.equal(past.secretaries.length, 0);
  });

  it("участник состава открывает карточки обращений в обоих списках", async () => {
    const res = await api<Schedule>(f.judgeA, "GET", "/api/docket");
    assert.equal(res.status, 200);
    assert.ok(res.body.upcoming.some((row) => row.href === `/cases/${f.caseId}`));
    assert.ok(res.body.past.some((row) => row.href === `/cases/${f.otherCaseId}`));
  });
});
