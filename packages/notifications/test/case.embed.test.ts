import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { CaseCardView } from "@court/core";
import { buildCaseEmbed } from "../src/embeds/case.embed";
import { componentText } from "./component-text";

const card = (over: Partial<CaseCardView> = {}): CaseCardView => ({
  id: "c1",
  serverId: "srv-1",
  title: "Исковое заявление о взыскании",
  url: "https://forum.example.com/threads/343/",
  statusName: "На рассмотрении",
  statusColor: "FEE75C",
  assignees: [
    { discordUserId: "111111111111111111", displayName: "Судья", role: "JUDGE" },
  ],
  embedChannelId: null,
  embedMessageId: null,
  cardSuppressed: false,
  ...over,
});

describe("Карточка обращения", () => {
  const contents = (container: ReturnType<typeof buildCaseEmbed>) => componentText(container.toJSON());
  it("название темы с форума и ссылка на неё", () => {
    const json = buildCaseEmbed(card()).toJSON();
    assert.equal(json.type, 17);
    assert.equal(json.accent_color, 0xfee75c);
    assert.match(contents(buildCaseEmbed(card())), /\[Исковое заявление о взыскании\]\(https:\/\/forum\.example\.com\/threads\/343\/\)/);
  });

  it("скобки в названии темы не закрывают ссылку раньше времени", () => {
    const text = contents(buildCaseEmbed(card({ title: "[FC] Название" })));
    assert.ok(text.includes(`[\\[FC\\] Название](${card().url})`));
  });

  it("показывает только статус и состав", () => {
    const json = buildCaseEmbed(card()).toJSON();
    assert.equal(json.components.length, 3);
    assert.match(contents(buildCaseEmbed(card())), /\*\*Статус:\*\*/);
    assert.match(contents(buildCaseEmbed(card())), /\*\*Состав:\*\*/);
  });

  it("состав перечислен упоминаниями с ролями", () => {
    const embed = contents(buildCaseEmbed(
      card({
        assignees: [
          { discordUserId: "222222222222222222", displayName: "Секретарь", role: "SECRETARY" },
          { discordUserId: "111111111111111111", displayName: "Судья", role: "JUDGE" },
        ],
      }),
    ));

    assert.match(embed, /<@111111111111111111> — Судья\n<@222222222222222222> — Секретарь/);
  });

  it("пустой состав так и подписан", () => {
    const embed = contents(buildCaseEmbed(card({ assignees: [] })));
    assert.match(embed, /не назначен/);
  });
});
