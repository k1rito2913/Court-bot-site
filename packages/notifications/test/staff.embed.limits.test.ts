import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { StaffPositionView } from "@court/core";
import { DISCORD_EMBED_LIMITS, buildStaffEmbeds } from "../src/embeds/staff.embed";

const positions = (count: number, membersEach = 1, nameLength = 20): StaffPositionView[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `p${index}`, name: `Должность ${index}`.padEnd(nameLength, "."), sortOrder: index,
    displayOptions: {},
    members: Array.from({ length: membersEach }, (_, m) => ({
      memberId: `m${index}-${m}`, discordUserId: `1${String(index).padStart(8, "0")}${String(m).padStart(9, "0")}`,
      displayName: `Сотрудник ${index}-${m}`,
    })),
  }));
const textContent = (container: ReturnType<typeof buildStaffEmbeds>[number]) =>
  container.toJSON().components.filter((component) => component.type === 10).map((component) => component.content).join("\n");

describe("Доска состава: пределы Discord", () => {
  it("показывает все 25 должностей в одном контейнере", () => {
    const containers = buildStaffEmbeds({ positions: positions(25) });
    assert.equal(containers.length, 1);
    assert.match(textContent(containers[0]!), /Должность 24/);
  });
  it("компактно группирует больше 25 должностей", () => {
    const containers = buildStaffEmbeds({ positions: positions(30) });
    assert.equal(containers.length, 1);
    assert.match(textContent(containers[0]!), /Должность 29/);
  });
  it("объединяет остаток после 36 должностей в последний TextDisplay", () => {
    const json = buildStaffEmbeds({ positions: positions(37) })[0]!.toJSON();
    const texts = json.components.filter((component) => component.type === 10);
    assert.equal(texts.length, 37); // заголовок и 36 блоков должностей
    assert.ok(json.components.length + 1 <= DISCORD_EMBED_LIMITS.componentsPerMessage);
    assert.deepEqual(texts.at(-1)!.content.match(/Должность \d+/g), ["Должность 35", "Должность 36"]);
  });
  it("соблюдает лимит символов и помечает пропущенные должности", () => {
    const containers = buildStaffEmbeds({ positions: positions(60, 6, 60) });
    const json = containers[0]!.toJSON();
    const contents = json.components.filter((component) => component.type === 10).map((component) => component.content);
    assert.ok(contents.join("").length <= DISCORD_EMBED_LIMITS.charsPerMessage);
    assert.ok(json.components.length <= DISCORD_EMBED_LIMITS.componentsPerMessage);
    assert.match(contents.join(""), /Ещё должностей: \d+/);
  });
  it("не обрывает упоминание участника при длинном списке", () => {
    const content = textContent(buildStaffEmbeds({ positions: positions(1, 250) })[0]!);
    assert.ok(content.length <= DISCORD_EMBED_LIMITS.charsPerMessage);
    assert.match(content, /• …/);
    assert.match(content, /<@\d+>/);
  });
});
