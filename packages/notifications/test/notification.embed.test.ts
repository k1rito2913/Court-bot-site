import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import type { PendingNotificationRecord } from "@court/core";
import { buildNotificationEmbed, leadLineFor } from "../src/embeds/notification.embed";
import { componentText } from "./component-text";

const caseCreated = (payload: Record<string, unknown> = {}): PendingNotificationRecord =>
  ({
    id: "n1",
    serverId: "s1",
    eventType: "CASE_CREATED",
    dedupeKey: "case:c1:created",
    payload: { caseId: "c1", caseTitle: "Исковое заявление №342", caseUrl: "https://forum.example.com/threads/342/", ...payload },
    attempts: 0,
    channelId: "100000000000000000",
    channelKind: "TEXT",
    mentions: [],
    isEnabled: true,
  }) satisfies PendingNotificationRecord;

const text = (embed: ReturnType<typeof buildNotificationEmbed>) =>
  componentText(embed.toJSON());
const field = (embed: ReturnType<typeof buildNotificationEmbed>, name: string) =>
  text(embed).split("\n").find((line) => line.startsWith(`**${name}:**`))?.slice(name.length + 5).trimStart();

describe("JUDGE_ASSIGNED", () => {
  it("keeps the introduction and renders the initiator line with and without a section", () => {
    const assigned: PendingNotificationRecord = {
      ...caseCreated(),
      eventType: "JUDGE_ASSIGNED",
      payload: {
        caseId: "c1",
        caseTitle: "Case",
        actorDiscordId: "222222222222222222",
        sectionName: "Верховном суде",
      },
    };
    const withSection = text(buildNotificationEmbed(assigned));
    const withoutSection = text(buildNotificationEmbed({
      ...assigned,
      payload: { ...assigned.payload, sectionName: undefined },
    }));

    assert.match(withSection, /<@222222222222222222> — Назначил Вас на обращение в Верховном суде\./);
    assert.match(withoutSection, /<@222222222222222222> — Назначил Вас на обращение\./);
    assert.equal(leadLineFor(assigned), "Вы были назначены на обращение");
  });
});

describe("Уведомление о новом обращении — автор и дата подачи", () => {
  it("показывает автора и дату подачи по Москве", () => {
    const embed = buildNotificationEmbed(caseCreated(), {
      authorName: "Cody__Cripson",
      postedAt: new Date("2026-08-29T21:11:06Z"),
    });
    assert.equal(field(embed, "Автор"), "Cody\\_\\_Cripson");
    assert.equal(field(embed, "Дата подачи"), "30.08.2026, 00:11 МСК");
  });

  it("если сведений нет — поля всё равно есть и говорят об этом", () => {
    const embed = buildNotificationEmbed(caseCreated(), null);
    assert.equal(field(embed, "Автор"), "не указан");
    assert.equal(field(embed, "Дата подачи"), "не указана");
  });

  it("у других уведомлений этих полей нет", () => {
    const embed = buildNotificationEmbed({ ...caseCreated(), eventType: "CASE_STALE" }, { authorName: "X", postedAt: new Date() });
    assert.equal(field(embed, "Автор"), undefined);
  });

  it("в предварительном предупреждении показывает время до минут по Москве", () => {
    const soon = {
      ...caseCreated({ dueAt: "2036-09-01T10:00:45.000Z" }),
      eventType: "DEADLINE_SOON",
    } satisfies PendingNotificationRecord;
    const embed = buildNotificationEmbed(soon);

    assert.equal(leadLineFor(soon), "Истекает срок ответа");
    assert.equal(field(embed, "Ответить до"), "01.09.2036, 13:00 МСК");
    assert.equal(field(embed, "Просрочка"), undefined);
  });
});

describe("Просроченный срок ответа", () => {
  const overdue = (dueAt?: string) => buildNotificationEmbed({
    ...caseCreated({ dueAt }), eventType: "DEADLINE_OVERDUE",
  });

  it("считает прошедшие дни, часы и минуты от срока ответа до отправки", (t) => {
    t.mock.method(Date, "now", () => Date.parse("2026-12-30T01:58:30Z"));
    const card = overdue("2026-12-28T23:43:00Z");
    assert.equal(field(card, "Ответить нужно было до"), "29.12.2026, 02:43 МСК");
    assert.equal(field(card, "Просрочка"), "1 д. 2 ч. 15 мин.");
    assert.equal(field(overdue("2026-12-30T00:58:30Z"), "Просрочка"), "1 ч.");
    assert.equal(field(overdue("2026-12-30T01:53:30Z"), "Просрочка"), "5 мин.");
    assert.equal(field(overdue("2026-12-30T01:58:10Z"), "Просрочка"), "менее минуты");
  });

  it("не выводит выдуманную длительность при отсутствующем, неверном или будущем сроке", () => {
    for (const dueAt of [undefined, "ошибка", "2099-01-01T00:00:00Z"]) {
      assert.equal(field(overdue(dueAt), "Просрочка"), undefined);
    }
  });
});
