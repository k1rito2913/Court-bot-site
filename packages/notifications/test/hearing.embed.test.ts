import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  buildHearingAnnouncementEmbed,
  buildHearingCancelledEmbed,
  buildHearingCancelledText,
  buildHearingMessage,
  formatHearingDate,
  type HearingAnnouncementView,
} from "../src/embeds/hearing.embed";
import { componentText } from "./component-text";

const base: HearingAnnouncementView = {
  caseTitle: "Исковое заявление №SC/FC-342",
  caseUrl: "https://forum.example.com/threads/342/",
  presidingJudge: { displayName: "Иван Иванов", discordUserId: "111111111111111111" },
  panelJudges: [],
  secretaries: [],
  plaintiffs: [],
  prosecutor: null,
  defendants: [],
  hearingAt: new Date("2026-09-20T12:00:00Z"),
  hearingPlace: "ls_city_hall",
  isOpen: true,
  guardRoleIds: [],
};

const text = (view: HearingAnnouncementView) =>
  componentText(buildHearingAnnouncementEmbed(view).toJSON());

describe("Объявление о судебном заседании", () => {
  it("при отмене упоминает участников только в текстовом оповещении", () => {
    const view = { ...base, secretaries: [{ displayName: "Анна", discordUserId: "222222222222222222" }] };
    const card = componentText(buildHearingCancelledEmbed(view).toJSON());
    assert.match(card, /Судебное заседание отменено\./);
    assert.ok(card.includes(base.caseUrl));
    assert.doesNotMatch(card, /<@/);
    assert.match(buildHearingCancelledText(view), /<@111111111111111111> <@222222222222222222>/);
  });

  it("заголовок — ссылка на тему обращения", () => {
    assert.equal(buildHearingAnnouncementEmbed(base).toJSON().type, 17);
    assert.match(
      text(base),
      /^## \[Исковое заявление №SC\/FC-342\]\(https:\/\/forum\.example\.com\/threads\/342\/\)/,
    );
  });

  it("человек с Discord показывается именем и упоминанием", () => {
    assert.match(text(base), /\*\*Председательствующий судья:\*\* Иван Иванов \| <@111111111111111111>/);
  });

  it("человек без Discord показывается одним именем", () => {
    const view = { ...base, plaintiffs: [{ displayName: "John Doe", discordUserId: null }] };

    assert.match(text(view), /\*\*Истец:\*\* John Doe$/m);
    assert.ok(!text(view).includes("<@John"));
  });

  it("необязательные стороны не выводятся пустыми строками", () => {
    const rendered = text(base);

    for (const label of ["Судьи коллегии", "Судебный секретарь", "Истец", "Ответчик", "Государственный обвинитель"]) {
      assert.ok(!rendered.includes(label), `${label} не должен появляться`);
    }
  });

  it("полный состав выводится в процессуальном порядке", () => {
    const view: HearingAnnouncementView = {
      ...base,
      panelJudges: [{ displayName: "Пётр Петров", discordUserId: "222222222222222222" }],
      secretaries: [{ displayName: "Анна Сидорова", discordUserId: null }],
      plaintiffs: [{ displayName: "John Doe", discordUserId: null }],
      prosecutor: { displayName: "Пров Обвинов", discordUserId: "333333333333333333" },
      defendants: [{ displayName: "Jane Roe", discordUserId: null }],
    };

    const order = [
      "Председательствующий судья",
      "Судья коллегии",
      "Судебный секретарь",
      "Истец",
      "Государственный обвинитель",
      "Ответчик",
    ].map((label) => text(view).indexOf(label));

    assert.deepEqual([...order].sort((a, b) => a - b), order, "порядок строк фиксирован");
    assert.ok(order.every((index) => index > 0));
  });

  it("каждый участник выводится отдельной строкой", () => {
    const view: HearingAnnouncementView = {
      ...base,
      defendants: [
        { displayName: "Jane Roe", discordUserId: "444444444444444444" },
        { displayName: "Mark Poe", discordUserId: "555555555555555555" },
      ],
    };

    assert.match(text(view), /^\*\*Ответчик №1:\*\* Jane Roe \| <@444444444444444444>$/m);
    assert.match(text(view), /^\*\*Ответчик №2:\*\* Mark Poe \| <@555555555555555555>$/m);
  });

  it("единственная сторона остаётся без номера", () => {
    const view = { ...base, plaintiffs: [{ displayName: "John Doe", discordUserId: null }] };

    assert.match(text(view), /^\*\*Истец:\*\* John Doe$/m);
    assert.ok(!text(view).includes("Истец №1"));
  });

  it("судьи коллегии идут строками без нумерации", () => {
    const view: HearingAnnouncementView = {
      ...base,
      panelJudges: [
        { displayName: "Пётр Петров", discordUserId: "222222222222222222" },
        { displayName: "Анна Сидорова", discordUserId: null },
      ],
    };

    assert.match(text(view), /^\*\*Судья коллегии:\*\* Пётр Петров \| <@222222222222222222>$/m);
    assert.match(text(view), /^\*\*Судья коллегии:\*\* Анна Сидорова$/m);
    assert.ok(!text(view).includes("Судья коллегии №"));
  });

  it("повторное упоминание одного человека не дублируется", () => {
    const twice = { displayName: "Jane Roe", discordUserId: "444444444444444444" };
    const rendered = text({ ...base, defendants: [twice, { ...twice }] });

    assert.equal(rendered.match(/<@444444444444444444>/g)?.length, 1);
    assert.ok(!rendered.includes("Ответчик №2"));
  });

  it("группы состава разделены пустой строкой", () => {
    const view: HearingAnnouncementView = {
      ...base,
      plaintiffs: [{ displayName: "John Doe", discordUserId: null }],
      defendants: [{ displayName: "Jane Roe", discordUserId: null }],
    };

    assert.match(text(view), /\*\*Истец:\*\* John Doe\n\n\*\*Ответчик:\*\* Jane Roe/);
  });

  it("дата пишется словами по московскому времени", () => {
    assert.equal(formatHearingDate(new Date("2026-09-20T12:00:00Z")), "20 СЕНТЯБРЯ 2026 года в 15:00");
  });

  it("режим заседания отражается в формулировке", () => {
    assert.match(text(base), /\*\*Открытое судебное заседание назначено на .* в зале судебных заседаний Капитолия города Лос-Сантос\.\*\*/);
    assert.match(text({ ...base, isOpen: false }), /\*\*Закрытое судебное заседание назначено/);
  });

  it("без выбранного места строка обходится без него", () => {
    const rendered = text({ ...base, hearingPlace: null });

    assert.match(rendered, /назначено на 20 СЕНТЯБРЯ 2026 года в 15:00\./);
    assert.ok(!rendered.includes(" в ."));
  });

  it("роли охраны зовутся отдельной строкой, а без них её нет", () => {
    assert.ok(!text(base).includes("Обеспечить порядок"));

    assert.match(
      text({ ...base, guardRoleIds: ["1506607933021098057"] }),
      /<@&1506607933021098057> Обеспечить порядок и охрану зала судебных заседаний/,
    );
  });
});

describe("Сообщение в общий канал", () => {
  it("сохраняет текст карточки, добавляя визуальный разделитель после заголовка", () => {
    const view: HearingAnnouncementView = {
      ...base,
      secretaries: [{ displayName: "Анна", discordUserId: "333333333333333333" }],
    };

    const card = buildHearingAnnouncementEmbed(view).toJSON();
    assert.deepEqual(card.components.map((part) => part.type), [10, 14, 10]);
    const blocks = card.components.filter((part) => part.type === 10).map((part) => part.content);
    assert.equal(blocks.join("\n\n"), buildHearingMessage(view));
  });

  it("содержит упоминания участников — они и дают уведомление", () => {
    const view: HearingAnnouncementView = {
      ...base,
      panelJudges: [{ displayName: "Пётр", discordUserId: "222222222222222222" }],
      guardRoleIds: ["333333333333333333"],
    };

    const message = buildHearingMessage(view);

    assert.match(message, /<@111111111111111111>/);
    assert.match(message, /<@222222222222222222>/);
    assert.match(message, /<@&333333333333333333>/);
  });

  it("укладывается в лимит сообщения Discord", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      displayName: `Участник с очень длинным именем номер ${i}`,
      discordUserId: `1111111111111111${String(i).padStart(2, "0")}`,
    }));

    const message = buildHearingMessage({ ...base, plaintiffs: many, defendants: many });

    assert.ok(message.length <= 2_000, `длина ${message.length}`);
  });

  it("обрезает длинную карточку до лимита контейнера Discord", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      displayName: `Участник с очень длинным именем номер ${i}`.repeat(3),
      discordUserId: `1111111111111${String(i).padStart(5, "0")}`,
    }));
    const embed = buildHearingAnnouncementEmbed({ ...base, plaintiffs: many, defendants: many }).toJSON();

    assert.ok(componentText(embed).length <= 4_000);
  });

  it("без участников с Discord остаётся читаемым текстом", () => {
    const message = buildHearingMessage({
      ...base,
      presidingJudge: { displayName: "Иван Иванов", discordUserId: null },
    });

    assert.match(message, /\*\*Председательствующий судья:\*\* Иван Иванов$/m);
    assert.ok(!message.includes("<@"));
  });
});
