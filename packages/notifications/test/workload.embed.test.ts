import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { WorkloadEntry } from "@court/core";
import { WORKLOAD_BOARD_TITLE, buildWorkloadEmbed } from "../src/embeds/workload.embed";

const entry = (over: Partial<WorkloadEntry> = {}): WorkloadEntry => ({
  memberId: "m1", discordUserId: "111111111111111111", displayName: "Luis Guerrero",
  positionName: "Верховный Судья", positionOrder: 10,
  cases: [{ caseId: "c1", label: "NoSC-435", url: "https://forum.example.com/threads/435/", statusName: "Передано в расследование", isOverdue: false }],
  ...over,
});
const contentOf = (entries: WorkloadEntry[]) => buildWorkloadEmbed(entries).toJSON().components
  .filter((component) => component.type === 10).map((component) => component.content).join("\n");

describe("Доска занятости", () => {
  it("содержит заголовок в Components V2 и не содержит времени", () => {
    const json = buildWorkloadEmbed([entry()]).toJSON();
    assert.equal(json.type, 17);
    assert.match(contentOf([entry()]), new RegExp(WORKLOAD_BOARD_TITLE));
    assert.equal("timestamp" in json, false);
  });
  it("подписывает сотрудника должностью", () => {
    assert.match(contentOf([entry()]), /Luis Guerrero — Верховный Судья/);
  });
  it("показывает тему обращения ссылкой рядом со статусом", () => {
    assert.match(contentOf([entry()]), /\[NoSC-435\]\(https:\/\/forum\.example\.com\/threads\/435\/\) — Передано в расследование/);
  });
  it("помечает просрочку", () => {
    const overdue = entry({ cases: [{ ...entry().cases[0]!, isOverdue: true }] });
    assert.match(contentOf([overdue]), /⚠️/);
  });
  it("сортирует сотрудников по порядку должности, затем имени", () => {
    const content = contentOf([
      entry({ memberId: "m2", displayName: "Lud Carridan", positionName: "Окружной Судья", positionOrder: 20 }),
      entry(),
    ]);
    assert.ok(content.indexOf("Luis Guerrero") < content.indexOf("Lud Carridan"));
  });
  it("оставляет пустую доску без дополнительных заглушек", () => {
    assert.equal(contentOf([]), `## ${WORKLOAD_BOARD_TITLE}`);
    assert.equal(buildWorkloadEmbed([]).toJSON().components.length, 1);
  });
  it("показывает пустое состояние сотрудника", () => {
    assert.equal(contentOf([entry({ cases: [] })]), `## ${WORKLOAD_BOARD_TITLE}\n**Luis Guerrero — Верховный Судья**`);
  });
  it("не обрывает ссылки и оставляет место следующему судье при большом числе дел", () => {
    const busy = entry({ cases: Array.from({ length: 100 }, () => entry().cases[0]!) });
    const text = contentOf([busy, entry({ displayName: "Судья 2", positionOrder: 20 })]);
    assert.match(text, /Luis Guerrero/);
    assert.match(text, /Передано в расследование\n• …\n\n\*\*Судья 2/);
    assert.ok(text.length <= 4000);
  });
  it("показывает больше 25 сотрудников и ограничивает общий текст 4000 символами", () => {
    const many = Array.from({ length: 30 }, (_, i) => entry({ memberId: `m${i}`, displayName: `Судья ${i}`, positionOrder: i }));
    const content = contentOf(many);
    assert.ok(content.length <= 4000);
    assert.match(content, /Судья 29|Ещё сотрудников: \d+/);
  });
});
