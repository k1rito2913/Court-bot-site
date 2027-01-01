import assert from "node:assert/strict";
import test from "node:test";
import { computeAccess } from "../lib/access-rules";

const base = { isDeveloper: false, permissionRole: null, inRoster: false, positions: [] as string[] };

test("посторонний без состава и роли — нет доступа", () => {
  const a = computeAccess(base);
  assert.equal(a.level, "NONE");
  assert.equal(a.isJudge, false);
  assert.equal(a.canManageTemplates, false);
});

test("член состава — судья: документы да, шаблоны нет", () => {
  const a = computeAccess({ ...base, inRoster: true, positions: ["Судья Верховного суда"] });
  assert.equal(a.level, "JUDGE");
  assert.equal(a.isJudge, true);
  assert.equal(a.isLeadership, false);
  assert.equal(a.canManageTemplates, false);
  assert.equal(a.legacyRole, "SUPREME_JUDGE");
});

test("федеральный состав получает только федеральные бланки", () => {
  assert.equal(computeAccess({ ...base, inRoster: true, positions: ["Федеральный судья"] }).legacyRole, "FEDERAL_JUDGE");
});

test("лидер и заместитель управляют шаблонами", () => {
  for (const role of ["LEADER", "DEPUTY_LEADER"]) {
    const a = computeAccess({ ...base, permissionRole: role });
    assert.equal(a.isLeadership, true);
    assert.equal(a.canManageTemplates, true);
  }
});

test("без выданной роли доступ к сайту даёт только состав суда", () => {
  assert.equal(computeAccess({ ...base, permissionRole: null }).level, "NONE");
  assert.equal(computeAccess({ ...base, permissionRole: null, inRoster: true }).level, "JUDGE");
});

test("владелец сервера лидером не становится, разработчик — из SYSTEM_ADMIN_DISCORD_IDS", () => {
  assert.equal(computeAccess(base).level, "NONE");
  assert.equal(computeAccess({ ...base, inRoster: true }).level, "JUDGE");
  assert.equal(computeAccess({ ...base, isDeveloper: true }).level, "DEVELOPER");
});

test("статус «Достопочтенный» присваивают и снимают лидер и заместитель лидера; разработчику доступно всё", () => {
  assert.equal(computeAccess({ ...base, permissionRole: "LEADER" }).canManageHonorable, true);
  assert.equal(computeAccess({ ...base, permissionRole: "DEPUTY_LEADER" }).canManageHonorable, true);
  assert.equal(computeAccess({ ...base, isDeveloper: true }).canManageHonorable, true);
  assert.equal(computeAccess({ ...base, inRoster: true }).canManageHonorable, false);
  assert.equal(computeAccess(base).canManageHonorable, false);
});
