import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { disconnectPrisma, getPrisma } from "@court/db";
import { databaseErrorCodes, isSchemaOutdated } from "../src/server";
import { caseSnapshot, planSnapshotRestore, restoreSnapshot } from "../src/snapshots";
import { webDistCandidates } from "../src/static";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const discordId = () => `7${Array.from(randomBytes(17), (b) => b % 10).join("")}`;

describe("Диагноз ошибок базы — по кодам, а не по тексту (F-23)", () => {
  it("коды Prisma и драйвера adapter-pg", () => {
    const missingColumn = { code: "P2022", meta: { driverAdapterError: { cause: { originalCode: "42703" } } } };
    assert.equal(isSchemaOutdated(databaseErrorCodes(missingColumn)), true);
    const raw = { code: "P2010", meta: { driverAdapterError: { cause: { originalCode: "42P01" } } } };
    assert.equal(isSchemaOutdated(databaseErrorCodes(raw)), true);
  });

  it("текст «does not exist» без кода — не необновлённая база", () => {
    assert.equal(isSchemaOutdated(databaseErrorCodes(new Error("Discord: channel does not exist"))), false);
  });
});

describe("Путь к собранной панели не зависит от папки запуска (F-19)", () => {
  it("из src и из dist/src — apps/web/dist", () => {
    const webDist = resolve("/repo/apps/web/dist");
    const fromSrc = webDistCandidates("/repo/apps/api/src", undefined);
    const fromDist = webDistCandidates("/repo/apps/api/dist/src", undefined);
    assert.ok(fromSrc.includes(webDist));
    assert.ok(fromDist.includes(webDist));
    assert.deepEqual(webDistCandidates("/x", "/srv/panel"), [resolve("/srv/panel")]);
  });
});

describe("Возврат удалённого обращения из журнала (F-33)", { skip: DATABASE_URL ? false : "нужна TEST_DATABASE_URL (PostgreSQL)" }, () => {
  let prisma: ReturnType<typeof getPrisma>;
  const serverId = randomUUID();

  before(async () => {
    prisma = getPrisma(DATABASE_URL!);
    await prisma.server.create({ data: { id: serverId, discordGuildId: discordId(), name: "restore-test" } });
  });

  after(async () => {
    await prisma.server.delete({ where: { id: serverId } }).catch(() => undefined);
    await disconnectPrisma();
  });

  it("удалённые с тех пор статус и сотрудник не мешают вернуть обращение", async () => {
    const status = await prisma.caseStatus.create({ data: { serverId, name: `Статус ${randomUUID().slice(0, 6)}` } });
    const user = await prisma.user.create({ data: { discordUserId: discordId(), username: "judge" } });
    const member = await prisma.serverMember.create({ data: { serverId, userId: user.id } });
    const created = await prisma.case.create({
      data: { serverId, externalId: `t-${randomUUID()}`, url: `https://forum.example/t/${randomUUID()}`, title: "Иск для возврата", statusId: status.id },
    });
    await prisma.caseAssignment.create({ data: { caseId: created.id, memberId: member.id } });

    const snapshot = await caseSnapshot(prisma, created.id);
    await prisma.case.delete({ where: { id: created.id } });
    await prisma.serverMember.delete({ where: { id: member.id } });
    await prisma.caseStatus.delete({ where: { id: status.id } });

    const plan = await planSnapshotRestore(prisma, snapshot);
    assert.equal(plan.blocked, null);
    assert.equal(plan.dropped, 1, "назначение удалённого сотрудника не возвращается");
    assert.ok(plan.cleared.includes("status_id"), "ссылка на удалённый статус обнуляется");

    await prisma.$transaction((tx) => restoreSnapshot(tx as never, snapshot));
    const back = await prisma.case.findUnique({ where: { id: created.id }, select: { title: true, statusId: true, assignments: { select: { id: true } } } });
    assert.equal(back?.title, "Иск для возврата");
    assert.equal(back?.statusId, null);
    assert.equal(back?.assignments.length, 0);
  });

  it("обращение удалённого окружения вернуть нельзя — понятная причина", async () => {
    const otherServer = randomUUID();
    await prisma.server.create({ data: { id: otherServer, discordGuildId: discordId(), name: "gone" } });
    const created = await prisma.case.create({
      data: { serverId: otherServer, externalId: `t-${randomUUID()}`, url: `https://forum.example/t/${randomUUID()}`, title: "Иск" },
    });
    const snapshot = await caseSnapshot(prisma, created.id);
    await prisma.server.delete({ where: { id: otherServer } });
    const plan = await planSnapshotRestore(prisma, snapshot);
    assert.match(plan.blocked ?? "", /server_id/);
  });
});
