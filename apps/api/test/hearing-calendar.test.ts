import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { disconnectPrisma, getPrisma } from "@court/db";
import { SessionService } from "../src/auth/session";
import { SESSION_COOKIE } from "../src/auth/cookies";
import type { AppContext } from "../src/context";
import { buildServer } from "../src/server";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as import("@court/shared").Logger;
const discordId = () => `7${Array.from(randomBytes(17), (b) => b % 10).join("")}`;
const DAY = 86_400_000;

describe("Заседания и публичный календарь", { skip: DATABASE_URL ? false : "нужна TEST_DATABASE_URL (PostgreSQL)" }, () => {
  let prisma: ReturnType<typeof getPrisma>;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let cookie = "";
  const serverA = randomUUID();
  const serverB = randomUUID();
  const developer = discordId();

  const env = {
    isProduction: false,
    corsOrigins: [],
    PUBLIC_WEB_URL: "http://localhost:5173",
    SESSION_SECRET: "x".repeat(32),
    SESSION_TTL_HOURS: 720,
    systemAdminDiscordIds: [developer],
    DISCORD_CLIENT_ID: "app",
    sessionCookie: { secure: false, sameSite: "lax" as const },
  } as unknown as AppContext["env"];

  const moscow = (days: number, hour: number) => {
    const d = new Date(Date.now() + days * DAY + 3 * 3_600_000);
    return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00`;
  };
  const utcOf = (local: string) => new Date(`${local}:00+03:00`);

  const newCase = async (serverId: string, title: string) =>
    prisma.case.create({
      data: { serverId, externalId: `t-${randomUUID()}`, url: `https://forum.example/t/${randomUUID()}`, title, listedAsCase: true },
      select: { id: true },
    });

  const putHearing = (serverId: string, caseId: string, body: Record<string, unknown>) =>
    app.inject({ method: "PUT", url: `/api/servers/${serverId}/cases/${caseId}/hearing`, headers: { cookie }, payload: body });

  let calendarShift = 0;
  const calendar = async (from: Date, to: Date) => {
    calendarShift += 1;
    const res = await app.inject({
      method: "GET",
      url: `/api/public/calendar?from=${new Date(from.getTime() + calendarShift).toISOString()}&to=${to.toISOString()}&limit=1000`,
    });
    assert.equal(res.statusCode, 200);
    return (res.json() as { items: { caseTitle: string; hearingAt: string; status: string }[] }).items;
  };

  before(async () => {
    prisma = getPrisma(DATABASE_URL!);
    for (const [id, name] of [[serverA, "Окружение A"], [serverB, "Окружение B"]] as const) {
      await prisma.server.create({ data: { id, discordGuildId: discordId(), name, isActive: true } });
    }
    const user = await prisma.user.create({ data: { discordUserId: developer, username: "dev" } });
    const sessions = new SessionService(prisma, 720);
    cookie = `${SESSION_COOKIE}=${await sessions.create(user.id, {})}`;
    app = await buildServer({
      prisma,
      env,
      logger: silent,
      sessions,
      oauth: {} as AppContext["oauth"],
      sync: { caseChanged: async () => undefined } as unknown as AppContext["sync"],
      cases: {} as AppContext["cases"],
      approvals: {} as AppContext["approvals"],
      messenger: {} as AppContext["messenger"],
      delivery: {} as AppContext["delivery"],
      recovery: {} as AppContext["recovery"],
      discord: { fetchUser: async () => null } as unknown as AppContext["discord"],
      journal: { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as AppContext["journal"],
    });
  });

  after(async () => {
    await app?.close();
    await prisma.server.deleteMany({ where: { id: { in: [serverA, serverB] } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { discordUserId: developer } }).catch(() => undefined);
    await disconnectPrisma();
  });

  it("замена и обмен ролями сохраняют иерархию в карточке и в списке обращений", async (t) => {
    const { id } = await newCase(serverA, "Обмен ролями");
    const position = await prisma.position.create({ data: { serverId: serverA, name: "Суд" } });
    const createMember = async (username: string) => {
      const user = await prisma.user.create({ data: { discordUserId: discordId(), username } });
      const member = await prisma.serverMember.create({
        data: { serverId: serverA, userId: user.id, positionMembers: { create: { positionId: position.id } } },
      });
      return member.id;
    };
    const [chair, panel, clerk, free] = await Promise.all([
      createMember("chair"), createMember("panel"), createMember("clerk"), createMember("free"),
    ]);
    t.after(async () => {
      await prisma.case.delete({ where: { id } });
      const members = await prisma.serverMember.findMany({ where: { id: { in: [chair, panel, clerk, free] } } });
      await prisma.position.delete({ where: { id: position.id } });
      await prisma.user.deleteMany({ where: { id: { in: members.map((m) => m.userId) } } });
    });
    await prisma.caseAssignment.createMany({ data: [
      { caseId: id, memberId: clerk, role: "SECRETARY", assignedAt: new Date(1000) },
      { caseId: id, memberId: panel, role: "JUDGE", assignedAt: new Date(2000) },
      { caseId: id, memberId: chair, role: "JUDGE", isPresiding: true, assignedAt: new Date(3000) },
    ] });
    const path = `/api/servers/${serverA}/cases`;
    const replace = async (replacesMemberId: string, memberId: string, role: string, status = 200, expectedMemberRole?: string | null) => {
      const res = await app.inject({
        method: "PUT", url: `${path}/${id}/assignments`, headers: { cookie },
        payload: { memberId, replacesMemberId, role, expectedMemberRole },
      });
      assert.equal(res.statusCode, status, res.body);
    };
    const check = async (presiding: string, judge: string, secretary: string) => {
      const detail = await app.inject({ method: "GET", url: `${path}/${id}`, headers: { cookie } });
      assert.equal(detail.statusCode, 200, detail.body);
      const data = detail.json();
      assert.equal(data.presidingMemberId, presiding);
      assert.deepEqual(data.panelMemberIds, [judge]);
      assert.deepEqual(data.secretaryMemberIds, [secretary]);
      assert.deepEqual(data.assignees.map((a: { memberId: string; role: string }) => [a.memberId, a.role]),
        [[presiding, "PRESIDING"], [judge, "PANEL_JUDGE"], [secretary, "SECRETARY"]]);
      const list = await app.inject({ method: "GET", url: path, headers: { cookie } });
      assert.equal(list.statusCode, 200, list.body);
      assert.deepEqual(list.json().items.find((item: { id: string }) => item.id === id).assignees, data.assignees);
    };
    await check(chair, panel, clerk);
    await replace(chair, free, "PRESIDING");
    await check(free, panel, clerk);
    await replace(chair, panel, "PRESIDING", 409);
    await replace(free, panel, "PRESIDING", 409, null);
    await replace(free, panel, "PRESIDING", 200, "PANEL_JUDGE");
    await check(panel, free, clerk);
    await replace(clerk, panel, "SECRETARY");
    await check(clerk, free, panel);
    await replace(free, panel, "PANEL_JUDGE");
    await check(clerk, panel, free);

    // Второе назначение в обмене отклонено — первое тоже должно откатиться.
    await prisma.positionMember.deleteMany({ where: { memberId: clerk } });
    await replace(clerk, free, "PRESIDING", 400);
    await check(clerk, panel, free);
    assert.equal(await prisma.caseAssignment.count({ where: { caseId: id, unassignedAt: { not: null } } }), 7);
  });

  it("перенос только даты не снимает судью и стороны (BUG-01)", async () => {
    const row = await newCase(serverA, "Дело о переносе №T-1/2026");
    const user = await prisma.user.create({ data: { discordUserId: discordId(), username: "judge" } });
    const member = await prisma.serverMember.create({ data: { serverId: serverA, userId: user.id, displayName: "Судья", isActive: true } });
    await prisma.caseAssignment.create({ data: { caseId: row.id, memberId: member.id, role: "JUDGE", isPresiding: true, activeFlag: true } });
    await prisma.caseParticipant.create({ data: { caseId: row.id, externalName: "Истец", side: "PLAINTIFF" } });

    const res = await putHearing(serverA, row.id, { hearingAt: moscow(20, 15), hearingPlace: "ls_city_hall" });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(await prisma.caseAssignment.count({ where: { caseId: row.id, activeFlag: true } }), 1);
    assert.equal(await prisma.caseParticipant.count({ where: { caseId: row.id } }), 1);
  });

  it("отменённое заседание видно в месяце заседания, а не в месяце отмены (BUG-14)", async () => {
    const row = await newCase(serverA, "Дело об отмене №T-2/2026");
    const local = moscow(40, 16);
    assert.equal((await putHearing(serverA, row.id, { hearingAt: local, hearingPlace: "ls_city_hall" })).statusCode, 200);
    assert.equal((await app.inject({ method: "DELETE", url: `/api/servers/${serverA}/cases/${row.id}/hearing`, headers: { cookie } })).statusCode, 200);

    const at = utcOf(local);
    const around = await calendar(new Date(at.getTime() - DAY), new Date(at.getTime() + DAY));
    const item = around.find((i) => i.caseTitle.includes("T-2/2026"));
    assert.equal(item?.status, "cancelled");
    assert.equal(item?.hearingAt, at.toISOString());

    const today = await calendar(new Date(Date.now() - DAY), new Date(Date.now() + DAY));
    assert.equal(today.find((i) => i.caseTitle.includes("T-2/2026")), undefined, "в окне даты отмены его нет");
  });

  it("перенесённое: на новой дате «назначено», на прежней «отложено»; после отмены и нового назначения — «назначено» (BUG-02)", async () => {
    const row = await newCase(serverA, "Дело о переносах №T-3/2026");
    const first = moscow(50, 11);
    const second = moscow(52, 11);
    assert.equal((await putHearing(serverA, row.id, { hearingAt: first, hearingPlace: "ls_city_hall" })).statusCode, 200);
    assert.equal((await putHearing(serverA, row.id, { hearingAt: second, hearingPlace: "ls_city_hall" })).statusCode, 200);

    const window = [new Date(utcOf(first).getTime() - DAY), new Date(utcOf(second).getTime() + DAY)] as const;
    const items = (await calendar(...window)).filter((i) => i.caseTitle.includes("T-3/2026"));
    assert.deepEqual(
      items.map((i) => [i.hearingAt, i.status]),
      [
        [utcOf(first).toISOString(), "postponed"],
        [utcOf(second).toISOString(), "scheduled"],
      ],
    );

    assert.equal((await app.inject({ method: "DELETE", url: `/api/servers/${serverA}/cases/${row.id}/hearing`, headers: { cookie } })).statusCode, 200);
    const third = moscow(55, 11);
    assert.equal((await putHearing(serverA, row.id, { hearingAt: third, hearingPlace: "ls_city_hall" })).statusCode, 200);
    const later = (await calendar(new Date(utcOf(second).getTime() - DAY), new Date(utcOf(third).getTime() + DAY))).filter((i) => i.caseTitle.includes("T-3/2026"));
    assert.deepEqual(
      later.map((i) => i.status),
      ["cancelled", "scheduled"],
    );
  });

  it("зал общий для всех окружений: то же место и время в другом окружении — 409 (POT-09)", async () => {
    const local = moscow(60, 18);
    const inA = await newCase(serverA, "Дело A №T-4/2026");
    const inB = await newCase(serverB, "Дело B №T-5/2026");
    assert.equal((await putHearing(serverA, inA.id, { hearingAt: local, hearingPlace: "ls_city_hall" })).statusCode, 200);
    const clash = await putHearing(serverB, inB.id, { hearingAt: local, hearingPlace: "ls_city_hall" });
    assert.equal(clash.statusCode, 409, clash.body);
  });

  it("гонка двух назначений в один зал: одно проходит, у проигравшего ничего не записано", async () => {
    const local = moscow(70, 12);
    const one = await newCase(serverA, "Гонка 1 №T-6/2026");
    const two = await newCase(serverA, "Гонка 2 №T-7/2026");
    const body = { hearingAt: local, hearingPlace: "ls_city_hall", plaintiffs: [{ displayName: "Сторона гонки" }] };
    const results = await Promise.all([putHearing(serverA, one.id, body), putHearing(serverA, two.id, body)]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);

    const loser = results[0]!.statusCode === 409 ? one.id : two.id;
    const row = await prisma.case.findUnique({ where: { id: loser }, select: { hearingAt: true } });
    assert.equal(row?.hearingAt, null);
    assert.equal(await prisma.caseParticipant.count({ where: { caseId: loser } }), 0);
    assert.equal(await prisma.caseEvent.count({ where: { caseId: loser } }), 0);
  });
});
