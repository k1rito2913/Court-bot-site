import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SITE_PARTY_PREFIX, planHearingParties, type BotParticipant, type SiteParty } from "../lib/hearing-parties";

const party = (id: string, role: string, name: string, discordUserId: string | null = null): SiteParty => ({ id, role, name, discordUserId });
const row = (id: string, side: string, externalName: string, externalId: string | null = null, discordUserId: string | null = null): BotParticipant => ({
  id,
  side,
  externalName,
  externalId,
  discordUserId,
});

describe("стороны заседания из сторон дела", () => {
  it("переносит стороны с теми же ролями и ссылкой на сторону дела", () => {
    const plan = planHearingParties(
      [party("p1", "PLAINTIFF", "Иван Истцов", "111111111111111111"), party("p2", "DEFENDANT", "Пётр Ответов"), party("p3", "PROSECUTOR", "Анна Обвинитель"), party("p4", "OTHER", "Олег Иной")],
      [],
    );
    assert.deepEqual(
      plan.create.map((r) => [r.side, r.externalName, r.externalId, r.discordUserId]),
      [
        ["PLAINTIFF", "Иван Истцов", `${SITE_PARTY_PREFIX}p1`, "111111111111111111"],
        ["DEFENDANT", "Пётр Ответов", `${SITE_PARTY_PREFIX}p2`, null],
        ["PROSECUTOR", "Анна Обвинитель", `${SITE_PARTY_PREFIX}p3`, null],
        ["OTHER", "Олег Иной", `${SITE_PARTY_PREFIX}p4`, null],
      ],
    );
    assert.deepEqual(plan.update, []);
    assert.deepEqual(plan.remove, []);
  });

  it("не переносит роли, которых у бота нет, и состав суда", () => {
    const plan = planHearingParties([party("w", "WITNESS", "Свидетель"), party("c", "COLLEGIUM", "Судья"), party("s", "SECRETARY", "Секретарь")], []);
    assert.deepEqual(plan.create, []);
  });

  it("переиспользует существующую запись бота — дубликат не создаётся, чужая запись не переписывается", () => {
    const plan = planHearingParties([party("p1", "PLAINTIFF", "  Иван   Истцов ", "111111111111111111")], [row("b1", "PLAINTIFF", "Иван Истцов", null, null)]);
    assert.deepEqual(plan.create, []);
    assert.deepEqual(plan.update, [{ id: "b1", data: { discordUserId: "111111111111111111" } }]);
    assert.deepEqual(plan.remove, []);
  });

  it("повторное сохранение без изменений ничего не меняет", () => {
    const parties = [party("p1", "PLAINTIFF", "Иван"), party("p2", "DEFENDANT", "Пётр")];
    const existing = [row("r1", "PLAINTIFF", "Иван", `${SITE_PARTY_PREFIX}p1`), row("r2", "DEFENDANT", "Пётр", `${SITE_PARTY_PREFIX}p2`)];
    assert.deepEqual(planHearingParties(parties, existing), { create: [], update: [], remove: [] });
  });

  it("сторону убрали из дела или сменили ей роль — её запись сайта уходит из заседания, записи панели остаются", () => {
    const existing = [
      row("r1", "PLAINTIFF", "Иван", `${SITE_PARTY_PREFIX}p1`),
      row("r2", "DEFENDANT", "Пётр", `${SITE_PARTY_PREFIX}p2`),
      row("panel", "REPRESENTATIVE", "Представитель из панели"),
    ];
    const plan = planHearingParties([party("p2", "PLAINTIFF", "Пётр")], existing);
    assert.deepEqual(plan.remove.sort(), ["r1", "r2"]);
    assert.deepEqual(plan.create.map((r) => [r.side, r.externalName]), [["PLAINTIFF", "Пётр"]]);
    assert.ok(!plan.remove.includes("panel"));
  });

  it("одинаковые стороны дела не задваивают запись заседания", () => {
    const plan = planHearingParties([party("p1", "PLAINTIFF", "Иван"), party("p2", "PLAINTIFF", "Иван")], []);
    assert.equal(plan.create.length, 1);
  });
});
