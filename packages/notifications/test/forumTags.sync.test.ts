import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DiscordSync } from "../src/sync";
import type { DeliveryResult, ForumThreadRead } from "../src/delivery";

const ok: DeliveryResult = { ok: true, messageId: null, retryable: false, error: null };
const forum = [
  { id: "t-dist", name: "Распределен" },
  { id: "t-review", name: "На рассмотрении" },
  { id: "t-hear", name: "Назначен суд" },
  { id: "t-no", name: "Нет дела" },
  { id: "t-has", name: "Есть дело" },
];
const silent = { info() {}, warn() {}, error() {}, debug() {} } as never;

function setup(options: {
  status: { isDefault: boolean; isTerminal: boolean; statKind: string } | null | undefined;
  hearingAt?: Date | null;
  read?: ForumThreadRead;
  hasTagSupport?: boolean;
}) {
  const calls: { threadId: string; tags: string[]; archived: boolean }[] = [];
  const delivery = {
    replaceEmbed: async () => ok,
    ...(options.hasTagSupport === false
      ? {}
      : {
          readForumThread: async (): Promise<ForumThreadRead> =>
            options.read ?? { ok: true, thread: { appliedTags: [], availableTags: forum, archived: false } },
          setThreadTags: async (threadId: string, tags: string[], state: { archived: boolean }) => {
            calls.push({ threadId, tags, archived: state.archived });
            return ok;
          },
        }),
  };
  const info = {
    serverId: "server-1",
    caseTitle: "Иск",
    caseUrl: "https://forum.example/t/1",
    assignmentChannelId: "thread-1",
    assignmentMessageId: "thread-1",
    presidingJudgeDiscordId: "111111111111111111",
    presidingJudgeName: "Судья",
    assignedAt: new Date("2026-10-20T12:00:00Z"),
    statusName: "Новое обращение",
    ...(options.status === undefined ? {} : { statusState: options.status }),
    isCollegial: false,
    panelJudges: [],
    secretaries: [],
    hearingAt: options.hearingAt ?? null,
    hearingPlace: null,
    hearingIsOpen: true,
    hearingCard: null,
    hearingNotice: null,
    parties: { PLAINTIFF: [], PROSECUTOR: [], DEFENDANT: [] },
  };
  const sync = new DiscordSync({
    delivery: delivery as never,
    bindings: {} as never,
    staff: {} as never,
    workload: {} as never,
    cases: {} as never,
    caseInfo: { getCaseInfo: async () => info, hasQueuedAssignment: async () => false } as never,
    logger: silent,
  });
  return { sync, calls };
}

describe("Теги ветки обращения в форуме", () => {
  it("после назначения судьи — «Распределен» и «Нет дела»", async () => {
    const { sync, calls } = setup({ status: { isDefault: true, isTerminal: false, statKind: "NEUTRAL" } });
    await sync.refreshCaseInfo("case-1");
    assert.deepEqual(calls, [{ threadId: "thread-1", tags: ["t-dist", "t-no"], archived: false }]);
  });

  it("назначено заседание — «Назначен суд» вместо прежнего, «Есть дело» не трогается", async () => {
    const { sync, calls } = setup({
      status: { isDefault: false, isTerminal: false, statKind: "ACCEPTED" },
      hearingAt: new Date("2026-11-01T12:00:00Z"),
      read: { ok: true, thread: { appliedTags: ["t-review", "t-has"], availableTags: forum, archived: true } },
    });
    await sync.refreshCaseInfo("case-1");
    assert.deepEqual(calls, [{ threadId: "thread-1", tags: ["t-hear", "t-has"], archived: true }]);
  });

  it("сообщение о назначении в обычном канале — тегов нет, ничего не ставится", async () => {
    const { sync, calls } = setup({ status: null, read: { ok: true, thread: null } });
    await sync.refreshCaseInfo("case-1");
    assert.equal(calls.length, 0);
  });

  it("без свойств статуса или без поддержки тегов — теги не трогаются", async () => {
    const noState = setup({ status: undefined });
    await noState.sync.refreshCaseInfo("case-1");
    assert.equal(noState.calls.length, 0);

    const noSupport = setup({ status: null, hasTagSupport: false });
    await noSupport.sync.refreshCaseInfo("case-1");
    assert.equal(noSupport.calls.length, 0);
  });

  it("сбой Discord при чтении ветки не ломает обновление карточки", async () => {
    const { sync, calls } = setup({ status: null, read: { ok: false, retryable: true, error: "503" } });
    await sync.refreshCaseInfo("case-1");
    assert.equal(calls.length, 0);
  });
});
