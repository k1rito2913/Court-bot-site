import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { DocumentClassifier, DEFAULT_DOCUMENT_TYPES } from "../src/classifier";

const classifier = new DocumentClassifier(
  DEFAULT_DOCUMENT_TYPES.map((t) => ({ ...t, id: `type-${t.key}` })),
);

describe("DocumentClassifier", () => {
  it("определяет иск по заголовку темы для первого сообщения", () => {
    const r = classifier.classify({
      title: "Исковое заявление №FC343",
      content: "РАЗДЕЛ I. ИНФОРМАЦИЯ О ФИГУРАНТАХ",
      attachmentNames: [],
      isFirstPost: true,
    });
    assert.equal(r.key, "claim");
    assert.equal(r.startsDeadline, true);
  });

  it("не считает иском каждый ответ в теме иска", () => {
    const r = classifier.classify({
      title: "Исковое заявление №FC343",
      content: "Добрый день, уточните пожалуйста",
      attachmentNames: [],
      isFirstPost: false,
    });
    assert.equal(r.key, "other");
  });

  it("распознаёт постановление по имени вложения — текста в посте нет", () => {
    const r = classifier.classify({
      content: "",
      attachmentNames: ["Принятие к производству.png"],
      isFirstPost: false,
    });
    assert.equal(r.key, "ruling");
    assert.equal(r.closesDeadline, true);
  });

  it("распознаёт резолютивную часть как решение", () => {
    const r = classifier.classify({
      content: "",
      attachmentNames: ["Резолютивка по уголовке.png"],
      isFirstPost: false,
    });
    assert.equal(r.key, "decision");
    assert.equal(r.closesDeadline, true);
  });

  it("ходатайство имеет приоритет над общим «заявлением»", () => {
    const r = classifier.classify({
      content: "Направляю настоящее ходатайство и заявление о переносе",
      attachmentNames: [],
      isFirstPost: false,
    });
    assert.equal(r.key, "motion");
  });

  it("постановление судьи важнее слова «ходатайство» в имени файла", () => {
    const r = classifier.classify({
      content: "",
      attachmentNames: ["Ходатайство УДОВЛЕТВОРИТЬ.png"],
      isFirstPost: false,
    });
    assert.equal(r.key, "decision");
  });

  it("не падает на битой регулярке в пользовательском правиле", () => {
    const broken = new DocumentClassifier([
      { id: "x", key: "broken", name: "Битое", priority: 1, startsDeadline: false, closesDeadline: false, patterns: [{ type: "regex", target: "any", value: "([" }] },
      ...DEFAULT_DOCUMENT_TYPES.map((t) => ({ ...t, id: `type-${t.key}` })),
    ]);
    const r = broken.classify({ content: "ходатайство", attachmentNames: [], isFirstPost: false });
    assert.equal(r.key, "motion");
  });

  it("неизвестное сохраняется как other с confident=false", () => {
    const r = classifier.classify({ content: "просто сообщение", attachmentNames: [], isFirstPost: false });
    assert.equal(r.key, "other");
    assert.equal(r.confident, false);
  });
});
