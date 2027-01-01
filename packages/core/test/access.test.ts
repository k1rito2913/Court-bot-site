import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { bestSiteAccess, computeSiteAccess } from "../src/site-access";
import {
  ACCESS_ROLES,
  hasSiteAccess,
  ROLE_SCOPES,
  SCOPES,
  can,
  canGrantRole,
  canManageAccess,
  deputyPermissionsOf,
  effectiveScopes,
  grantableDeputyPermissions,
  grantableRoles,
  storeDeputyPermissions,
} from "../src/access";

describe("Иерархия ролей", () => {
  it("разработчик может всё, включая технический журнал", () => {
    const developer = { role: "DEVELOPER" as const, extraScopes: [] };
    for (const scope of Object.values(SCOPES)) {
      assert.ok(can(developer, scope), `нет права ${scope}`);
    }
  });

  it("лидер управляет своим сервером полностью", () => {
    const leader = { role: "LEADER" as const, extraScopes: [] };
    for (const scope of [
      SCOPES.staffManage,
      SCOPES.casesManage,
      SCOPES.statusesManage,
      SCOPES.parserManage,
      SCOPES.settingsManage,
      SCOPES.accessManage,
    ]) {
      assert.ok(can(leader, scope), `лидер должен иметь ${scope}`);
    }
  });

  it("лидер не видит технический журнал и чужие серверы", () => {
    const leader = { role: "LEADER" as const, extraScopes: [] };
    assert.equal(can(leader, SCOPES.logsView), false);
    assert.equal(can(leader, SCOPES.serversView), false);
  });

  it("точечные права не открывают журнал в обход роли", () => {
    const leader = { role: "LEADER" as const, extraScopes: [SCOPES.logsView] };
    assert.equal(ROLE_SCOPES.LEADER.includes(SCOPES.logsView), false);
    assert.ok(effectiveScopes(leader).includes(SCOPES.logsView));
  });

  it("роли «Сотрудник» нет: ролей доступа ровно три", () => {
    assert.deepEqual([...ACCESS_ROLES], ["DEVELOPER", "LEADER", "DEPUTY_LEADER"]);
  });

  it("зам. лидера ведёт сервер, но не раздаёт доступы", () => {
    const deputy = { role: "DEPUTY_LEADER" as const, extraScopes: [] };
    assert.ok(can(deputy, SCOPES.settingsManage));
    assert.ok(can(deputy, SCOPES.approvalsDecide));
    assert.ok(can(deputy, SCOPES.reportsPublish));
    assert.equal(can(deputy, SCOPES.accessManage), false);
  });

  it("точечное право расширяет заместителя без смены роли", () => {
    const deputy = { role: "DEPUTY_LEADER" as const, extraScopes: [SCOPES.accessManage] };
    assert.ok(can(deputy, SCOPES.accessManage));
    assert.equal(can(deputy, SCOPES.logsView), false);
  });

  it("роль разработчика не выдаётся никем и никогда", () => {
    assert.equal(canGrantRole("DEVELOPER", "DEVELOPER"), false);
    assert.equal(canGrantRole("LEADER", "DEVELOPER"), false);
    assert.ok(!grantableRoles("DEVELOPER").includes("DEVELOPER"));
  });

  it("выдавать можно только роли строго ниже своей", () => {
    assert.ok(canGrantRole("DEVELOPER", "LEADER"));
    assert.ok(canGrantRole("LEADER", "DEPUTY_LEADER"));
    assert.equal(canGrantRole("LEADER", "LEADER"), false, "лидер не плодит равных себе");
    assert.equal(canGrantRole("DEPUTY_LEADER", "DEPUTY_LEADER"), false);
    assert.equal(canGrantRole("DEPUTY_LEADER", "LEADER"), false);
  });

  it("лидер может выдавать только роли ниже своей", () => {
    assert.deepEqual(grantableRoles("LEADER"), ["DEPUTY_LEADER"]);
    assert.deepEqual(grantableRoles("DEVELOPER"), ["LEADER", "DEPUTY_LEADER"]);
    assert.deepEqual(grantableRoles("DEPUTY_LEADER"), []);
  });
});

describe("права заместителя — галочки лидера (BUG-07)", () => {
  const deputy = (...permissions: string[]) => ({ role: "DEPUTY_LEADER" as const, extraScopes: storeDeputyPermissions(permissions) });

  it("заместитель, назначенный до галочек, сохраняет прежние права", () => {
    assert.deepEqual(deputyPermissionsOf([]), ["workspace", "docflow", "economy", "audit"]);
    const legacy = { role: "DEPUTY_LEADER" as const, extraScopes: [] };
    assert.ok(can(legacy, SCOPES.economyManage));
    assert.ok(can(legacy, SCOPES.docflowManage));
    assert.equal(can(legacy, SCOPES.accessManage), false);
  });

  it("каждая галочка открывает только свой раздел", () => {
    const economy = deputy("economy");
    assert.ok(can(economy, SCOPES.economyManage));
    assert.ok(can(economy, SCOPES.economyView));
    assert.equal(can(economy, SCOPES.casesManage), false);
    assert.equal(can(economy, SCOPES.settingsManage), false);
    assert.equal(can(economy, SCOPES.auditView), false);
    assert.equal(can(economy, SCOPES.docflowManage), false);
    assert.ok(can(economy, SCOPES.casesView));
    assert.ok(can(economy, SCOPES.staffView));

    const audit = deputy("audit");
    assert.ok(can(audit, SCOPES.auditView));
    assert.ok(can(audit, SCOPES.auditRestore));
    assert.equal(can(audit, SCOPES.economyView), false);
  });

  it("ни одной галочки — только просмотр обращений и состава", () => {
    const none = deputy();
    assert.deepEqual(deputyPermissionsOf(none.extraScopes), []);
    assert.deepEqual(effectiveScopes(none).sort(), [SCOPES.casesView, SCOPES.staffView].sort());
  });

  it("лидер и разработчик ставят любые галочки, заместитель с «Управлением» — только свои", () => {
    assert.equal(grantableDeputyPermissions({ role: "LEADER", extraScopes: [] }).length, 5);
    assert.deepEqual(grantableDeputyPermissions(deputy("management", "economy")), ["economy", "management"]);
    assert.deepEqual(grantableDeputyPermissions(deputy("economy")), []);
  });

  it("заместитель с «Управлением» меняет только заместителей не сильнее себя", () => {
    const manager = deputy("management", "economy", "workspace");
    assert.ok(canManageAccess(manager, deputy("economy")));
    assert.ok(canManageAccess(manager, deputy("economy", "workspace", "management")));
    assert.equal(canManageAccess(manager, deputy("audit")), false, "у цели есть право, которого нет у него");
    assert.equal(canManageAccess(manager, { role: "LEADER", extraScopes: [] }), false);
    assert.equal(canManageAccess(deputy("economy"), deputy()), false, "без галочки «Управление» — никого");
    assert.ok(canManageAccess({ role: "LEADER", extraScopes: [] }, deputy("audit", "management")));
    assert.equal(canManageAccess({ role: "LEADER", extraScopes: [] }, { role: "LEADER", extraScopes: [] }), false);
  });

  it("сайт: шаблоны актов меняет заместитель только с «Документооборотом»", () => {
    const base = { isDeveloper: false, permissionRole: "DEPUTY_LEADER", inRoster: false, positions: [] as string[] };
    assert.equal(computeSiteAccess({ ...base, permissionScopes: storeDeputyPermissions(["economy"]) }).canManageTemplates, false);
    assert.equal(computeSiteAccess({ ...base, permissionScopes: storeDeputyPermissions(["docflow"]) }).canManageTemplates, true);
    assert.equal(computeSiteAccess({ ...base, permissionScopes: [] }).canManageTemplates, true);
    assert.equal(computeSiteAccess({ ...base, permissionRole: "LEADER" }).canManageTemplates, true);
  });

  it("сайт: права руководства у заместителя — по галочкам, как в панели (H1)", () => {
    const base = { isDeveloper: false, permissionRole: "DEPUTY_LEADER", inRoster: false, positions: [] as string[] };
    const economyOnly = computeSiteAccess({ ...base, permissionScopes: storeDeputyPermissions(["economy"]) });
    assert.equal(economyOnly.isLeadership, true);
    assert.equal(economyOnly.canManageCases, false);
    assert.equal(economyOnly.canDecideApprovals, false);
    assert.equal(economyOnly.canManageStaff, false);
    assert.equal(economyOnly.canManageSettings, false);
    assert.equal(economyOnly.canManageHonorable, false);

    const workspace = computeSiteAccess({ ...base, permissionScopes: storeDeputyPermissions(["workspace"]) });
    assert.equal(workspace.canManageCases, true);
    assert.equal(workspace.canDecideApprovals, true);
    assert.equal(workspace.canManageHonorable, true);
    assert.equal(workspace.canManageTemplates, false);

    assert.equal(computeSiteAccess({ ...base, permissionScopes: storeDeputyPermissions([]) }).canManageCases, false);
    assert.equal(computeSiteAccess({ ...base, permissionScopes: [] }).canManageCases, true);
    assert.equal(computeSiteAccess({ ...base, permissionRole: "LEADER" }).canDecideApprovals, true);
    assert.equal(computeSiteAccess({ ...base, permissionRole: null, isDeveloper: true }).canManageCases, true);
    assert.equal(computeSiteAccess({ ...base, permissionRole: null, inRoster: true }).canManageCases, false);
  });

  it("сайт и панель считают права заместителя одинаково", () => {
    const sets: string[][] = [[], ["economy"], ["workspace"], ["docflow"], ["workspace", "docflow", "audit"]];
    for (const set of sets) {
      const scopes = storeDeputyPermissions(set);
      const grant = { role: "DEPUTY_LEADER" as const, extraScopes: scopes };
      const site = computeSiteAccess({ isDeveloper: false, permissionRole: "DEPUTY_LEADER", inRoster: false, positions: [], permissionScopes: scopes });
      assert.equal(site.canManageCases, can(grant, SCOPES.casesManage), `cases.manage при ${set}`);
      assert.equal(site.canDecideApprovals, can(grant, SCOPES.approvalsDecide), `approvals.decide при ${set}`);
      assert.equal(site.canManageStaff, can(grant, SCOPES.staffManage), `staff.manage при ${set}`);
      assert.equal(site.canManageSettings, can(grant, SCOPES.settingsManage), `settings.manage при ${set}`);
      assert.equal(site.canManageTemplates, can(grant, SCOPES.docflowManage), `docflow.manage при ${set}`);
    }
  });

  it("сайт: на неосновном сервере роль руководства прав не даёт", () => {
    const leaderElsewhere = bestSiteAccess([
      { isDeveloper: false, permissionRole: null, inRoster: true, positions: [] },
      { isDeveloper: false, permissionRole: "LEADER", inRoster: false, positions: [] },
    ]).flags;
    assert.equal(leaderElsewhere.canManageCases, false);
    assert.equal(leaderElsewhere.canDecideApprovals, false);
  });
});

describe("доступ к сайту — одно правило для сайта и панели", () => {
  const base = { isDeveloper: false, permissionRole: null, inRoster: false, positions: [] as string[] };

  it("уровни и права сайта", () => {
    assert.equal(computeSiteAccess(base).level, "NONE");
    assert.equal(computeSiteAccess({ ...base, inRoster: true }).level, "JUDGE");
    assert.equal(computeSiteAccess({ ...base, permissionRole: "LEADER" }).isLeadership, true);
    assert.equal(computeSiteAccess({ ...base, permissionRole: "STAFF" }).level, "NONE");
    assert.equal(computeSiteAccess({ ...base, inRoster: true }).isLeadership, false);
    const dev = computeSiteAccess({ ...base, isDeveloper: true });
    assert.equal(dev.level, "DEVELOPER");
    assert.equal(dev.canManageHonorable, true);
  });

  it("панель решает «пускать ли на сайт» тем же правилом", () => {
    assert.equal(hasSiteAccess({ isDeveloper: false, role: null, inRoster: false }), false);
    assert.equal(hasSiteAccess({ isDeveloper: false, role: "DEPUTY_LEADER", inRoster: false }), true);
    assert.equal(hasSiteAccess({ isDeveloper: false, role: null, inRoster: true }), true);
  });
});
