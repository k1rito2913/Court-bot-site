import { strict as assert } from "node:assert";
import { it } from "node:test";
import Fastify from "fastify";
import type { AppContext } from "../src/context";
import { registerStaffRoutes } from "../src/routes/staff.routes";
import type { Guards } from "../src/middleware/rbac";

it("У выбывшего сотрудника видны только должности на момент выбытия", async () => {
  const leftAt = new Date("2026-04-05T12:00:00.000Z");
  const positionMember = (id: string, name: string, removedAt: Date, deletedAt: Date | null = null) => ({
    removedAt,
    position: { id, name, deletedAt },
  });
  const member = (id: string, departure: Date | null, positionMembers: ReturnType<typeof positionMember>[]) => ({
    id,
    user: { discordUserId: "local-user", username: "local-user", isLocalOnly: true, globalName: null, avatarUrl: null },
    displayName: null,
    forumUsername: null,
    passportNumber: null,
    leftAt: departure,
    positionMembers,
  });
  const members = [
    member("left", leftAt, [
      positionMember("judge", "Судья", new Date(leftAt)),
      positionMember("chair", "Председатель коллегии", new Date(leftAt), new Date("2026-04-06T12:00:00Z")),
      positionMember("earlier", "Стажёр", new Date("2026-04-05T11:59:59.999Z")),
      positionMember("deleted-before", "Помощник", new Date(leftAt), new Date("2026-04-05T11:00:00Z")),
    ]),
    member("unknown-left", null, [positionMember("judge", "Судья", new Date(leftAt))]),
    member("unassigned", leftAt, []),
  ];
  const ctx = {
    prisma: {
      serverMember: { findMany: async () => members },
      $queryRaw: async () => [],
    },
  } as unknown as AppContext;
  const guards = {
    requireServerAccess: () => async (request: { serverId: string }) => {
      request.serverId = "server-1";
    },
  } as unknown as Guards;
  const app = Fastify();
  registerStaffRoutes(app, ctx, guards);

  try {
    const response = await app.inject({ method: "GET", url: "/api/servers/server-1/removed-members" });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().map((row: { positions: unknown }) => row.positions), [
      [
        { id: "judge", name: "Судья" },
        { id: "chair", name: "Председатель коллегии" },
      ],
      [],
      [],
    ]);
  } finally {
    await app.close();
  }
});
