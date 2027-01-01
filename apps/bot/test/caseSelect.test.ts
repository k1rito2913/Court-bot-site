import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { AssignedCaseView, CourtMemberOption, StatusView } from "../src/client/services";
import { buildCasePicker } from "../src/lib/caseStatusView";
import { buildCaseModal, FIELD, PANEL_NONE } from "../src/lib/caseModal";
import { unique, uniqueOptions } from "../src/lib/selectOptions";

const caseView = (over: Partial<AssignedCaseView> = {}): AssignedCaseView => ({
  caseId: "ccd3163f-215a-4eed-819c-0547cf2fbc38",
  title: "Исковое заявление №FC342",
  url: "https://forum.example.com/threads/342/",
  statusId: "status-1",
  statusName: "На рассмотрении",
  roles: ["JUDGE"],
  ...over,
});

const member = (over: Partial<CourtMemberOption> = {}): CourtMemberOption => ({
  memberId: "member-1",
  discordUserId: "111111111111111111",
  displayName: "Иванов Иван",
  positions: ["Судья"],
  ...over,
});

function optionsOf(modal: ReturnType<typeof buildCaseModal>, customId: string) {
  const json = modal.toJSON() as {
    components: { component?: { custom_id?: string; options?: { value: string; label: string }[] } }[];
  };

  const found = json.components.find((row) => row.component?.custom_id === customId);
  return found?.component?.options ?? [];
}

const modalWith = (over: Partial<Parameters<typeof buildCaseModal>[0]> = {}) =>
  buildCaseModal({
    caseView: caseView(),
    statuses: [] as StatusView[],
    courtMembers: [],
    presidingMemberId: null,
    panelMemberIds: [],
    secretaryMemberId: null,
    hearing: { date: "", time: "" },
    hearingPlace: null,
    now: new Date("2026-09-10T09:00:00Z"),
    ...over,
  });

describe("Уникальность пунктов SelectMenu", () => {
  it("одно обращение даёт одну option, даже если пришло дважды", () => {
    const duplicated = [caseView(), caseView()];

    const { components } = buildCasePicker(duplicated);
    const options = components[0]!.toJSON().components[0]!.options ?? [];

    assert.equal(options.length, 1);
    assert.equal(options[0]!.value, "ccd3163f-215a-4eed-819c-0547cf2fbc38");
  });

  it("список обращений не превышает 4000 символов", () => {
    const cases = Array.from({ length: 25 }, (_, i) =>
      caseView({ caseId: `case-${i}`, title: `Title ${i} ${"x".repeat(200)}` }),
    );
    const { container } = buildCasePicker(cases);
    const json = container.toJSON() as { components: { content?: string }[] };
    const text = json.components.map((component) => component.content ?? "").join("");
    assert.ok(text.length <= 4000);
  });

  it("отделяет заголовок от обращений и сохраняет подписи статуса и роли", () => {
    const { container } = buildCasePicker([caseView()]);
    assert.deepEqual(container.toJSON().components, [
      { type: 10, content: "## Ваши обращения" },
      { type: 14, divider: true, spacing: 1 },
      { type: 10, content: "• [Исковое заявление №FC342](https://forum.example.com/threads/342/)\n-# статус: **На рассмотрении** · судья" },
    ]);
  });

  it("значения пунктов не повторяются ни при каком входе", () => {
    const many = [
      caseView(),
      caseView(),
      caseView({ caseId: "other", title: "Жалоба №7" }),
      caseView({ caseId: "other", title: "Жалоба №7" }),
    ];

    const { components } = buildCasePicker(many);
    const values = (components[0]!.toJSON().components[0]!.options ?? []).map((o) => o.value);

    assert.deepEqual(values, [...new Set(values)], "value обязаны быть уникальны");
    assert.equal(values.length, 2);
  });

  it("uniqueOptions режет лишнее и соблюдает лимиты Discord", () => {
    const items = Array.from({ length: 40 }, (_, i) => ({ id: `id-${i % 30}` }));

    const options = uniqueOptions(
      items,
      (item) => item.id,
      (item) => ({ label: "x".repeat(200), value: item.id, description: "y".repeat(200) }),
    );

    assert.equal(options.length, 25, "Discord принимает не больше 25 пунктов");
    assert.ok(options.every((o) => o.label.length <= 100));
    assert.ok(options.every((o) => (o.description?.length ?? 0) <= 100));
    assert.deepEqual(
      options.map((o) => o.value),
      [...new Set(options.map((o) => o.value))],
    );
  });

  it("первое вхождение побеждает — порядок не перетасовывается", () => {
    const result = unique(
      [{ id: "a", n: 1 }, { id: "b", n: 2 }, { id: "a", n: 3 }],
      (item) => item.id,
    );

    assert.deepEqual(result.map((r) => r.n), [1, 2]);
  });
});

describe("Модальное окно: кандидаты только из состава суда", () => {
  it("переключателя «коллегиальное рассмотрение: да/нет» больше нет", () => {
    const modal = modalWith({
      courtMembers: [member(), member({ memberId: "member-2", displayName: "Петров Пётр" })],
      presidingMemberId: "member-1",
    });

    const ids = (modal.toJSON() as { components: { component?: { custom_id?: string } }[] })
      .components.map((row) => row.component?.custom_id);

    assert.ok(!ids.includes("collegial"), "старый переключатель должен быть удалён");
    assert.ok(ids.includes(FIELD.panelJudge), "вместо него — выбор судьи коллегии");
  });

  it("председательствующий не предлагается в коллегию", () => {
    const options = optionsOf(
      modalWith({
        courtMembers: [member(), member({ memberId: "member-2", displayName: "Петров Пётр" })],
        presidingMemberId: "member-1",
      }),
      FIELD.panelJudge,
    );

    assert.deepEqual(options.map((o) => o.value), ["member-2"]);
  });

  it("уже назначенный судья коллегии не предлагается повторно", () => {
    const options = optionsOf(
      modalWith({
        courtMembers: [
          member(),
          member({ memberId: "member-2", displayName: "Петров Пётр" }),
          member({ memberId: "member-3", displayName: "Сидоров Сидор" }),
        ],
        presidingMemberId: "member-1",
        panelMemberIds: ["member-2"],
      }),
      FIELD.panelJudge,
    );

    assert.deepEqual(options.map((o) => o.value), [PANEL_NONE, "member-3"]);
  });

  it("«убрать коллегию» появляется только когда коллегия собрана", () => {
    const options = optionsOf(
      modalWith({ courtMembers: [member()], presidingMemberId: null }),
      FIELD.panelJudge,
    );

    assert.ok(!options.some((o) => o.value === PANEL_NONE));
  });

  it("сотрудник с несколькими должностями не задваивается", () => {
    const options = optionsOf(
      modalWith({
        courtMembers: [
          member({ positions: ["Судья", "Председатель"] }),
          member({ positions: ["Секретарь"] }),
        ],
      }),
      FIELD.secretary,
    );

    assert.equal(options.length, 1);
  });

  it("секретарь выбирается из состава, а не из участников Discord", () => {
    const options = optionsOf(
      modalWith({ courtMembers: [member({ memberId: "member-9" })] }),
      FIELD.secretary,
    );

    assert.deepEqual(options.map((o) => o.value), ["member-9"]);
  });

  it("пустой состав не роняет сборку окна", () => {
    assert.doesNotThrow(() => modalWith({ courtMembers: [] }));
    assert.deepEqual(optionsOf(modalWith({ courtMembers: [] }), FIELD.secretary), []);
  });
});
