import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { SessionService } from "../src/session.service";
import { expireWarrants } from "../src/warrant-expiry";
import { disconnectPrisma, getPrisma } from "../src/client";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

describe("Сессии и ордера", { skip: DATABASE_URL ? false : "нужна TEST_DATABASE_URL (PostgreSQL)" }, () => {
  const prisma = DATABASE_URL ? getPrisma(DATABASE_URL) : (null as never);
  after(async () => {
    if (DATABASE_URL) await disconnectPrisma();
  });

  const newUser = () =>
    prisma.user.create({ data: { discordUserId: `8${Date.now()}${Math.floor(Math.random() * 1e6)}`, username: "session-test" } });

  it("сессия старше абсолютного срока не действует, даже если её продлевали", async () => {
    const user = await newUser();
    const sessions = new SessionService(prisma, 720, undefined, 24);
    const token = await sessions.create(user.id, {});
    assert.ok(await sessions.resolve(token), "свежая сессия действует");

    await prisma.session.updateMany({ where: { userId: user.id }, data: { createdAt: new Date(Date.now() - 48 * 3_600_000) } });
    assert.equal(await sessions.resolve(token), null);
    assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0, "просроченная запись удалена");
    await prisma.user.delete({ where: { id: user.id } });
  });

  it("продление не заходит за абсолютный срок", async () => {
    const user = await newUser();
    const sessions = new SessionService(prisma, 10, undefined, 12);
    const token = await sessions.create(user.id, {});
    const createdAt = new Date(Date.now() - 6 * 3_600_000);
    await prisma.session.updateMany({ where: { userId: user.id }, data: { createdAt, expiresAt: new Date(Date.now() + 3_600_000) } });
    const resolved = await sessions.resolve(token);
    assert.ok(resolved?.renewedUntil);
    assert.equal(resolved!.renewedUntil!.getTime(), createdAt.getTime() + 12 * 3_600_000);
    await prisma.user.delete({ where: { id: user.id } });
  });

  it("воркер переводит просроченные действующие ордера в «Срок истёк» и поднимает версию", async () => {
    const expired = randomUUID();
    const active = randomUUID();
    const executed = randomUUID();
    const base = { type: "SA", subject: "Тест", issuedBy: "Тест" };
    await prisma.warrant.createMany({
      data: [
        { id: expired, number: `T-${expired}`, status: "ACTIVE", expiresAt: new Date(Date.now() - 60_000), ...base },
        { id: active, number: `T-${active}`, status: "ACTIVE", expiresAt: new Date(Date.now() + 3_600_000), ...base },
        { id: executed, number: `T-${executed}`, status: "EXECUTED", expiresAt: new Date(Date.now() - 60_000), ...base },
      ],
    });
    assert.ok((await expireWarrants(prisma)) >= 1);
    const rows = await prisma.warrant.findMany({ where: { id: { in: [expired, active, executed] } }, select: { id: true, status: true, version: true } });
    const byId = new Map(rows.map((row) => [row.id, row]));
    assert.equal(byId.get(expired)?.status, "EXPIRED");
    assert.equal(byId.get(expired)?.version, 2);
    assert.equal(byId.get(active)?.status, "ACTIVE");
    assert.equal(byId.get(executed)?.status, "EXECUTED", "исполненный ордер не переписывается");

    const logged = await prisma.auditLog.findMany({ where: { action: "SITE_WARRANT_EXPIRED", entityId: { in: [expired, active, executed] } } });
    assert.deepEqual(logged.map((row) => row.entityId), [expired], "записан только истёкший ордер");
    assert.equal(logged[0]?.origin, "worker");
    await expireWarrants(prisma);
    assert.equal(await prisma.auditLog.count({ where: { action: "SITE_WARRANT_EXPIRED", entityId: expired } }), 1, "повторный проход не дублирует запись");

    await prisma.auditLog.deleteMany({ where: { action: "SITE_WARRANT_EXPIRED", entityId: expired } });
    await prisma.warrant.deleteMany({ where: { id: { in: [expired, active, executed] } } });
  });
});
