import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { FORUM_TAG, forumStatusTag, planForumTags } from "../src/forum-tags";

const initial = { isDefault: true, isTerminal: false, statKind: "NEUTRAL" };
const review = { isDefault: false, isTerminal: false, statKind: "ACCEPTED" };
const resolved = { isDefault: false, isTerminal: true, statKind: "RESOLVED" };
const rejected = { isDefault: false, isTerminal: true, statKind: "REJECTED" };

describe("Тег состояния ветки обращения", () => {
  it("первоначальный статус или его отсутствие — «Распределен»", () => {
    assert.equal(forumStatusTag({ status: initial, hearingAt: null }), FORUM_TAG.distributed);
    assert.equal(forumStatusTag({ status: null, hearingAt: null }), FORUM_TAG.distributed);
  });

  it("статус сменили с первоначального — «На рассмотрении»", () => {
    assert.equal(forumStatusTag({ status: review, hearingAt: null }), FORUM_TAG.review);
    assert.equal(forumStatusTag({ status: { isDefault: false, isTerminal: false, statKind: "RETURNED" }, hearingAt: null }), FORUM_TAG.review);
  });

  it("назначено заседание — «Назначен суд»", () => {
    const hearingAt = new Date("2026-11-01T12:00:00Z");
    assert.equal(forumStatusTag({ status: review, hearingAt }), FORUM_TAG.hearing);
    assert.equal(forumStatusTag({ status: initial, hearingAt }), FORUM_TAG.hearing);
  });

  it("окончательные решения важнее заседания", () => {
    const hearingAt = new Date("2026-11-01T12:00:00Z");
    assert.equal(forumStatusTag({ status: resolved, hearingAt }), FORUM_TAG.completed);
    assert.equal(forumStatusTag({ status: rejected, hearingAt }), FORUM_TAG.rejected);
    assert.equal(forumStatusTag({ status: { isDefault: false, isTerminal: true, statKind: "NEUTRAL" }, hearingAt: null }), FORUM_TAG.completed);
  });
});

const forum = [
  { id: "t-dist", name: "Распределен" },
  { id: "t-review", name: "На рассмотрении" },
  { id: "t-done", name: "Завершен" },
  { id: "t-rej", name: "Отказан" },
  { id: "t-has", name: "Есть дело" },
  { id: "t-no", name: "Нет дела" },
  { id: "t-hear", name: "Назначен суд" },
  { id: "t-urgent", name: "Срочно" },
];

describe("Набор тегов ветки", () => {
  it("назначение судьи: «Распределен» + «Нет дела»", () => {
    assert.deepEqual(planForumTags({ available: forum, applied: [], statusTag: FORUM_TAG.distributed }), ["t-dist", "t-no"]);
  });

  it("смена состояния снимает прежний тег, «Есть дело» судьи остаётся", () => {
    const next = planForumTags({ available: forum, applied: ["t-dist", "t-has"], statusTag: FORUM_TAG.review });
    assert.deepEqual(next, ["t-review", "t-has"]);
  });

  it("«Нет дела» не возвращается, если судья его снял, а прочие теги сохраняются", () => {
    const next = planForumTags({ available: forum, applied: ["t-review", "t-urgent"], statusTag: FORUM_TAG.hearing });
    assert.deepEqual(next, ["t-hear", "t-urgent"]);
  });

  it("всё уже стоит — менять нечего", () => {
    assert.equal(planForumTags({ available: forum, applied: ["t-no", "t-review"], statusTag: FORUM_TAG.review }), null);
  });

  it("тега нет в форуме — состояние не трогается и тег не создаётся", () => {
    const withoutHearing = forum.filter((tag) => tag.id !== "t-hear");
    assert.equal(planForumTags({ available: withoutHearing, applied: ["t-review", "t-has"], statusTag: FORUM_TAG.hearing }), null);
    const withoutNoCase = forum.filter((tag) => tag.id !== "t-no");
    assert.deepEqual(planForumTags({ available: withoutNoCase, applied: [], statusTag: FORUM_TAG.distributed }), ["t-dist"]);
    assert.equal(planForumTags({ available: [{ id: "x", name: "Другое" }], applied: [], statusTag: FORUM_TAG.distributed }), null);
  });

  it("названия сравниваются без учёта регистра, пробелов и «ё»", () => {
    const loose = [{ id: "a", name: "  распределён " }, { id: "b", name: "НЕТ ДЕЛА" }];
    assert.deepEqual(planForumTags({ available: loose, applied: [], statusTag: FORUM_TAG.distributed }), ["a", "b"]);
  });

  it("не больше пяти тегов: состояние и «есть ли дело» важнее прочих", () => {
    const many = [...forum, ...["e1", "e2", "e3", "e4"].map((id) => ({ id, name: id }))];
    const next = planForumTags({ available: many, applied: ["t-dist", "t-has", "e1", "e2", "e3"], statusTag: FORUM_TAG.completed });
    assert.deepEqual(next, ["t-done", "t-has", "e1", "e2", "e3"]);
  });
});
