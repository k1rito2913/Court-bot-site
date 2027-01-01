import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCaseInfoEmbed, type CaseInfoView } from "../src/embeds/caseInfo.embed";
import { componentText } from "./component-text";

const base: CaseInfoView = {
  presidingJudgeDiscordId: "111111111111111111",
  presidingJudgeName: "Kirito",
  assignedAt: new Date("2026-09-10T12:00:00Z"),
  statusName: "Принято",
  isCollegial: false,
  panelJudges: [],
  secretaries: [],
  hearingAt: null,
  hearingPlace: null,
};

const lines = (view: CaseInfoView): string[] =>
  componentText(buildCaseInfoEmbed(view).toJSON())
    .split("\n")
    .map((line) => line.replace(/^(### |-# )/, "").replace(/^\*\*(.+?):\*\*/, "$1:"));

const names = (view: CaseInfoView): string[] =>
  lines(view).filter((line) => line.includes(":")).map((line) => line.split(":")[0]!);

const valueOf = (view: CaseInfoView, name: string): string | undefined => {
  const prefix = `${name}: `;
  return lines(view).find((line) => line.startsWith(prefix))?.slice(prefix.length).replace(/^`|`$/g, "");
};

describe("Карточка дела", () => {
  it("показывает председательствующего, дату назначения и статус", () => {
    const card = buildCaseInfoEmbed(base).toJSON();
    assert.equal(card.accent_color, 0x5865f2);
    assert.deepEqual(card.components.slice(0, 2), [
      { type: 10, content: "### Председательствующий судья: <@111111111111111111>\n-# Дата назначения: 10.09.2026, 15:00 МСК" },
      { type: 10, content: "**Статус:** `Принято`" },
    ]);
    assert.deepEqual(names(base), ["Председательствующий судья", "Дата назначения", "Статус"]);
    assert.equal(valueOf(base, "Председательствующий судья"), "<@111111111111111111>");
    assert.equal(valueOf(base, "Статус"), "Принято");
  });

  it("незаполненные обязательные поля показываются прочерком", () => {
    const empty: CaseInfoView = {
      ...base,
      presidingJudgeDiscordId: null,
      presidingJudgeName: null,
      assignedAt: null,
      statusName: null,
    };

    assert.equal(valueOf(empty, "Председательствующий судья"), "отсутствует");
    assert.equal(valueOf(empty, "Дата назначения"), "-");
    assert.equal(valueOf(empty, "Статус"), "-");
  });

  it("необязательные пункты появляются только после заполнения", () => {
    assert.equal(names(base).includes("Коллегиальное рассмотрение"), false);
    assert.equal(names(base).includes("Секретарь суда"), false);

    const full: CaseInfoView = {
      ...base,
      isCollegial: true,
      panelJudges: [{ discordUserId: "222222222222222222", displayName: "Asuna" }],
      secretaries: [{ discordUserId: "333333333333333333", displayName: "Silica" }],
      hearingAt: new Date("2026-09-20T15:30:00Z"),
    };

    assert.deepEqual(names(full), [
      "Председательствующий судья",
      "Дата назначения",
      "Статус",
      "Коллегиальное рассмотрение",
      "Судьи коллегии",
      "Секретарь суда",
    ]);
    assert.equal(valueOf(full, "Коллегиальное рассмотрение"), "Да");
  });

  it("участник без Discord показывается именем, а не сломанным упоминанием", () => {
    const local: CaseInfoView = {
      ...base,
      presidingJudgeDiscordId: "local:abc",
      presidingJudgeName: "Luis Guerrero",
    };

    assert.equal(valueOf(local, "Председательствующий судья"), "Luis Guerrero");
  });

  it("снятого судью показывает прямо, а не прочерком", () => {
    const orphan: CaseInfoView = {
      ...base,
      presidingJudgeDiscordId: null,
      presidingJudgeName: null,
    };

    assert.match(valueOf(orphan, "Председательствующий судья") ?? "", /отсутствует/);
  });

  it("дата и место заседания в карточке не показываются", () => {
    const scheduled: CaseInfoView = {
      ...base,
      hearingPlace: "ls_city_hall",
      hearingAt: new Date("2026-09-20T15:30:00Z"),
    };

    assert.equal(names(scheduled).includes("Место проведения суда"), false);
    assert.equal(names(scheduled).includes("Дата и время заседания"), false);
  });

  it("команда остаётся в карточке при любом статусе", () => {
    for (const statusName of ["Принято", "Рассмотрено", "Отказано", null]) {
      const view: CaseInfoView = { ...base, statusName };
      const json = buildCaseInfoEmbed(view, "1546806224798879804").toJSON();
      const content = componentText(json);

      assert.match(content, /команду \/обращение/);
      assert.equal(json.type, 17);
    }
  });

  it("отделяет подсказку про команду тонкой линией после всех полей", () => {
    const card = buildCaseInfoEmbed({ ...base, secretaries: [{ discordUserId: "333333333333333333", displayName: "Секретарь" }] });
    assert.deepEqual(card.toJSON().components.slice(-2), [
      { type: 14, divider: true, spacing: 1 },
      { type: 10, content: "-# Для управления статусом и другими элементами используйте команду /обращение" },
    ]);
  });
});
