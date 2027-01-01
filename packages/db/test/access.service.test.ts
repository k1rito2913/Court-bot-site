import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { DEPUTY_PERMISSIONS, canUsePanel, deputyPermissionsOf, storeDeputyPermissions, type AccessRole } from "@court/core";
import { grantAccess, revokeAccess } from "../src/access.service";

type Row = { role: AccessRole; scopes: string[] };

function memoryDb() {
  const rows = new Map<string, Row>();
  const key = (serverId: string, userId: string) => `${serverId}:${userId}`;
  const permission = {
    async findUnique(args: { where: { serverId_userId: { serverId: string; userId: string } } }) {
      const row = rows.get(key(args.where.serverId_userId.serverId, args.where.serverId_userId.userId));
      return row ? { ...row } : null;
    },
    async upsert(args: { where: { serverId_userId: { serverId: string; userId: string } }; update: Partial<Row>; create: Row }) {
      const k = key(args.where.serverId_userId.serverId, args.where.serverId_userId.userId);
      const current = rows.get(k);
      const next = current ? { ...current, ...args.update } : { role: args.create.role, scopes: args.create.scopes };
      rows.set(k, next as Row);
      return next;
    },
    async deleteMany(args: { where: { serverId: string; userId: string } }) {
      return { count: rows.delete(key(args.where.serverId, args.where.userId)) ? 1 : 0 };
    },
  };
  return { db: { permission } as never, rows, get: (userId: string) => rows.get(`S:${userId}`) };
}

describe("доступ к веб-панели: общая операция бота и панели", () => {
  for (const role of ["LEADER", "DEPUTY_LEADER"] as const) {
    it(`${role}: снятие доступа удаляет запись целиком`, async () => {
      const { db, get } = memoryDb();
      const actor: AccessRole = role === "LEADER" ? "DEVELOPER" : "LEADER";
      assert.equal((await grantAccess(db, { serverId: "S", actor: { role: actor, extraScopes: [] }, targetUserId: "u", role })).ok, true);
      assert.equal(canUsePanel(get("u")!.role), true);
      const revoked = await revokeAccess(db, { serverId: "S", actor: { role: actor, extraScopes: [] }, targetUserId: "u" });
      assert.ok(revoked.ok && revoked.changed);
      assert.equal(get("u"), undefined, "в списке доступов человека больше нет — и роли «Сотрудник» тоже");
    });
  }

  it("повторное снятие — понятный отказ, последующая выдача возвращает доступ", async () => {
    const { db, get } = memoryDb();
    await grantAccess(db, { serverId: "S", actor: { role: "LEADER", extraScopes: [] }, targetUserId: "d", role: "DEPUTY_LEADER" });
    await revokeAccess(db, { serverId: "S", actor: { role: "LEADER", extraScopes: [] }, targetUserId: "d" });
    const again = await revokeAccess(db, { serverId: "S", actor: { role: "LEADER", extraScopes: [] }, targetUserId: "d" });
    assert.ok(!again.ok && again.code === "NOT_FOUND");
    const granted = await grantAccess(db, { serverId: "S", actor: { role: "LEADER", extraScopes: [] }, targetUserId: "d", role: "DEPUTY_LEADER" });
    assert.ok(granted.ok && granted.changed);
    assert.equal(get("d")!.role, "DEPUTY_LEADER");
    assert.deepEqual(deputyPermissionsOf(get("d")!.scopes), [...DEPUTY_PERMISSIONS]);
  });

  it("заместитель с «Управлением» выдаёт другому только свои галочки и не трогает себя", async () => {
    const { db, get } = memoryDb();
    const manager = { role: "DEPUTY_LEADER" as const, extraScopes: storeDeputyPermissions(["management", "economy"]) };
    const tooMuch = await grantAccess(db, { serverId: "S", actor: manager, targetUserId: "x", role: "DEPUTY_LEADER", permissions: ["audit"] });
    assert.ok(!tooMuch.ok && tooMuch.code === "FORBIDDEN");
    const ok = await grantAccess(db, { serverId: "S", actor: manager, targetUserId: "x", role: "DEPUTY_LEADER" });
    assert.ok(ok.ok);
    assert.deepEqual(deputyPermissionsOf(get("x")!.scopes), ["economy", "management"], "по умолчанию — его собственные");
    const self = await grantAccess(db, { serverId: "S", actor: manager, actorUserId: "me", targetUserId: "me", role: "DEPUTY_LEADER", permissions: [] });
    assert.ok(!self.ok && self.code === "FORBIDDEN");
    const leader = await grantAccess(db, { serverId: "S", actor: manager, targetUserId: "y", role: "LEADER" });
    assert.ok(!leader.ok);
  });

  it("снять доступ у равного или старшего нельзя", async () => {
    const { db } = memoryDb();
    await grantAccess(db, { serverId: "S", actor: { role: "DEVELOPER", extraScopes: [] }, targetUserId: "l", role: "LEADER" });
    const denied = await revokeAccess(db, { serverId: "S", actor: { role: "LEADER", extraScopes: [] }, targetUserId: "l" });
    assert.ok(!denied.ok && denied.code === "FORBIDDEN");
  });

  it("разработчику доступно всё", () => {
    assert.equal(canUsePanel("DEVELOPER"), true);
  });
});
