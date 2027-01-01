import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { environmentLabelOf, environmentLabels } from "../src/environments";

describe("Названия окружений", () => {
  it("своё название берётся из settings, пустое и не-строка — как не заданное", () => {
    assert.equal(environmentLabelOf({ environmentLabel: "  Верховный суд " }), "Верховный суд");
    assert.equal(environmentLabelOf({ environmentLabel: "   " }), null);
    assert.equal(environmentLabelOf({ environmentLabel: 5 }), null);
    assert.equal(environmentLabelOf(null), null);
    assert.equal(environmentLabelOf([]), null);
  });

  it("без названия — номер по общему списку, с названием — название", () => {
    const labels = environmentLabels([
      { id: "a", settings: {} },
      { id: "b", settings: { environmentLabel: "Окружной суд" } },
      { id: "c", settings: { defaultStatusesSeeded: true } },
    ]);
    assert.deepEqual([...labels.values()], ["Окружение 1", "Окружной суд", "Окружение 3"]);
  });

  it("единственное окружение без названия не нумеруется", () => {
    assert.equal(environmentLabels([{ id: "a", settings: {} }]).get("a"), "Основное окружение");
  });
});

import { bestSiteAccess, parseCourtGuildIds, type SiteAccessInput } from "../src/site-access";

describe("Несколько серверов суда (COURT_GUILD_ID)", () => {
  const none: SiteAccessInput = { isDeveloper: false, permissionRole: null, inRoster: false, positions: [] };

  it("список ID через запятую, пробел или «;», без повторов и мусора", () => {
    assert.deepEqual(parseCourtGuildIds("1415087643372552347,1138204357427470346"), ["1415087643372552347", "1138204357427470346"]);
    assert.deepEqual(parseCourtGuildIds(" 1415087643372552347 ; 1415087643372552347, abc "), ["1415087643372552347"]);
    assert.deepEqual(parseCourtGuildIds(undefined), []);
  });

  it("судья только во втором окружении попадает на сайт", () => {
    const { flags, index } = bestSiteAccess([none, { ...none, inRoster: true, positions: ["Судья"] }]);
    assert.equal(flags.level, "JUDGE");
    assert.equal(index, 1);
  });

  it("лидер и заместитель — только по роли на основном сервере (первом в списке)", () => {
    const leader = bestSiteAccess([{ ...none, permissionRole: "LEADER" }, { ...none, inRoster: true }]);
    assert.equal(leader.flags.level, "LEADER");
    assert.equal(leader.flags.isLeadership, true);
    assert.equal(leader.index, 0);
    const deputy = bestSiteAccess([{ ...none, permissionRole: "DEPUTY_LEADER" }, { ...none, inRoster: true }]);
    assert.equal(deputy.flags.level, "DEPUTY_LEADER");
    assert.equal(deputy.flags.canManageTemplates, true);
  });

  it("лидер на не основном сервере — только доступ судьи, без прав руководства", () => {
    const other = bestSiteAccess([none, { ...none, permissionRole: "LEADER" }]);
    assert.equal(other.flags.level, "JUDGE");
    assert.equal(other.flags.isLeadership, false);
    assert.equal(other.flags.canManageTemplates, false);
  });

  it("владелец сервера без выданной роли — не лидер ни на каком сервере", () => {
    assert.equal(bestSiteAccess([none, none]).flags.level, "NONE");
    assert.equal(bestSiteAccess([{ ...none, inRoster: true }, none]).flags.isLeadership, false);
  });

  it("при равных правах — сервер, указанный раньше; без прав — нет доступа", () => {
    assert.equal(bestSiteAccess([{ ...none, inRoster: true }, { ...none, inRoster: true }]).index, 0);
    assert.equal(bestSiteAccess([none, none]).flags.level, "NONE");
  });
});
