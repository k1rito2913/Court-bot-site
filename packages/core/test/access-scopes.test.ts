import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { canManageAccess, storeDeputyPermissions, type AccessGrant } from "../src/access";

describe("Управление заместителями и точечные права", () => {
  const manager: AccessGrant = { role: "DEPUTY_LEADER", extraScopes: storeDeputyPermissions(["workspace", "management"]) };

  it("заместитель с теми же галочками — можно", () => {
    assert.equal(canManageAccess(manager, { role: "DEPUTY_LEADER", extraScopes: storeDeputyPermissions(["workspace"]) }), true);
  });

  it("у цели точечное право сверх прав выдающего — нельзя", () => {
    const target = storeDeputyPermissions(["workspace"], ["economy.manage"]);
    assert.equal(canManageAccess(manager, { role: "DEPUTY_LEADER", extraScopes: target }), false);
  });

  it("точечное право в пределах прав выдающего — можно", () => {
    const target = storeDeputyPermissions(["workspace"], ["cases.manage"]);
    assert.equal(canManageAccess(manager, { role: "DEPUTY_LEADER", extraScopes: target }), true);
  });

  it("лидер управляет любым заместителем", () => {
    const leader: AccessGrant = { role: "LEADER", extraScopes: [] };
    assert.equal(canManageAccess(leader, { role: "DEPUTY_LEADER", extraScopes: storeDeputyPermissions([], ["economy.manage"]) }), true);
  });
});
