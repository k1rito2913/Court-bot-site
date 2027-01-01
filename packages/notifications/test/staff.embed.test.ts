import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { StaffPositionView } from "@court/core";
import { STAFF_BOARD_TITLE, buildStaffEmbed } from "../src/embeds/staff.embed";

const position = (over: Partial<StaffPositionView> = {}): StaffPositionView => ({
  id: "p1", name: "Судья Верховного суда", sortOrder: 10, displayOptions: {},
  members: [{ memberId: "m1", discordUserId: "111111111111111111", displayName: "Судья" }], ...over,
});
const contentOf = (container: ReturnType<typeof buildStaffEmbed>) => container.toJSON().components
  .filter((component) => component.type === 10).map((component) => component.content).join("\n");

describe("Доска состава", () => {
  it("содержит фиксированный заголовок и V2 текстовый компонент", () => {
    const json = buildStaffEmbed({ positions: [position()] }).toJSON();
    assert.equal(json.type, 17);
    assert.deepEqual(json.components.map((part) => part.type), [10, 14, 10]);
    assert.deepEqual(json.components[0], { type: 10, content: `## ${STAFF_BOARD_TITLE}` });
    assert.deepEqual(json.components[1], { type: 14, divider: true, spacing: 1 });
  });
  it("не содержит временной метки", () => {
    assert.equal("timestamp" in buildStaffEmbed({ positions: [position()] }).toJSON(), false);
  });
  it("даёт каждой должности отдельный TextDisplay", () => {
    const components = buildStaffEmbed({ positions: [
      position({ id: "p1", name: "Первая" }),
      position({ id: "p2", name: "Вторая", sortOrder: 20 }),
    ] }).toJSON().components;
    assert.deepEqual(components.map((part) => part.type), [10, 14, 10, 10]);
    assert.equal(components[2]?.type === 10 && components[2].content, "**Первая**\n• <@111111111111111111>");
    assert.equal(components[3]?.type === 10 && components[3].content, "**Вторая**\n• <@111111111111111111>");
  });
  it("сортирует группы по заданному порядку", () => {
    const content = contentOf(buildStaffEmbed({ positions: [
      position({ id: "p2", name: "Секретарь", sortOrder: 20 }),
      position({ id: "p1", name: "Председатель", sortOrder: 10 }),
    ] }));
    assert.ok(content.indexOf("Председатель") < content.indexOf("Секретарь"));
  });
  it("скрывает пустую группу, если это настроено", () => {
    const content = contentOf(buildStaffEmbed({ positions: [position({ members: [], displayOptions: { hideWhenEmpty: true } })] }));
    assert.equal(content, `## ${STAFF_BOARD_TITLE}`);
  });
  it("после последней пустой должности нет отступа или невидимых символов", () => {
    const content = contentOf(buildStaffEmbed({ positions: [position({ members: [] })] }));
    assert.equal(content, `## ${STAFF_BOARD_TITLE}\n**Судья Верховного суда**`);
  });
  it("оставляет пустые должности на своих местах и не добавляет под ними пустые строки", () => {
    const content = contentOf(buildStaffEmbed({ positions: [
      position({ id: "p3", name: "Судья", sortOrder: 30 }),
      position({ id: "p1", name: "СВЭГ", sortOrder: 10, members: [] }),
      position({ id: "p2", name: "Секретарь", sortOrder: 20, members: [] }),
    ] }));
    assert.equal(content, `## ${STAFF_BOARD_TITLE}\n**СВЭГ**\n**Секретарь**\n**Судья**\n• <@111111111111111111>`);
  });
});
