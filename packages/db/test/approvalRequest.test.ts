import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { AppError } from "@court/shared";
import { requestApprovalDecision } from "../src/approval-workflow";

function fakes(options: { racedStatusId: string | null }) {
  let lookups = 0;
  let posted = 0;
  const prisma = {
    statusApproval: {
      findFirst: async () => {
        lookups += 1;
        return lookups === 1 || !options.racedStatusId ? null : { id: "approval-1", statusId: options.racedStatusId };
      },
      create: async () => {
        throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
      },
      update: async () => ({}),
    },
    case: { findUniqueOrThrow: async () => ({ title: "Иск", url: "https://forum.example/t/1" }) },
    caseStatus: { findUniqueOrThrow: async () => ({ name: "Рассмотрено" }) },
    user: { findUniqueOrThrow: async () => ({ discordUserId: "100000000000000001" }) },
  };
  const messenger = {
    requestDecision: async () => {
      posted += 1;
      return null;
    },
    settle: async () => undefined,
    announce: async () => undefined,
  };
  return { deps: { prisma: prisma as never, messenger }, posted: () => posted };
}

const input = { serverId: "server-1", caseId: "case-1", statusId: "status-1", requestedByUserId: "user-1" };

describe("Заявка на решение: гонка двух запросов", () => {
  it("проигравший получает заявку победителя, сообщение в Discord не дублируется", async () => {
    const { deps, posted } = fakes({ racedStatusId: "status-1" });
    const result = await requestApprovalDecision(deps, input);
    assert.deepEqual(result, { id: "approval-1", created: false });
    assert.equal(posted(), 0);
  });

  it("заявка соседа на другое решение — понятный отказ 409", async () => {
    const { deps } = fakes({ racedStatusId: "status-2" });
    await assert.rejects(requestApprovalDecision(deps, input), (err: unknown) => err instanceof AppError && err.code === "APPROVAL_PENDING");
  });

  it("конфликт без открытой заявки не маскируется", async () => {
    const { deps } = fakes({ racedStatusId: null });
    await assert.rejects(requestApprovalDecision(deps, input), /Unique constraint failed/);
  });
});
