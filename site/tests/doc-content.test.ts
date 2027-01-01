import assert from "node:assert/strict";
import test from "node:test";
import { htmlToText, normalizeContent, primarySigner, templateContent, textToHtml } from "../lib/doc-content";
import { proceedingsContent, summonsContent } from "../lib/notices";

test("обращение и номер повестки передаются в шапку отдельными полями", () => {
  const source = { caseTitle: "№FC-123", timezone: "UTC", presiding: null };
  const party = { id: "1", name: "Иван Петров", passport: "", role: "PLAINTIFF" };
  const summons = summonsContent(source, party);
  assert.equal(summons.caseNumber, source.caseTitle);
  assert.equal(summons.documentCode, "FC-123-И.П.");
  const notice = proceedingsContent(source, [party]);
  assert.equal(notice.caseNumber, source.caseTitle);
  assert.equal(notice.documentCode, "");
});

test("старый формат шаблона (массив разделов с текстом) переводится в HTML", () => {
  const c = normalizeContent(JSON.stringify([{ title: "Установил", body: "Первая строка\nвторая\n\nНовый абзац <b>" }]));
  assert.equal(c.sections.length, 1);
  assert.equal(c.sections[0].title, "Установил");
  assert.equal(c.sections[0].html, "<p>Первая строка<br>вторая</p><p>Новый абзац &lt;b&gt;</p>");
});

test("старые поля author/position становятся первым подписантом", () => {
  const c = normalizeContent({ author: "Kirito Polarized", position: "Судья", sections: [] });
  assert.deepEqual(primarySigner(c), { name: "Kirito Polarized", position: "Судья" });
});

test("шаблон хранит только текст — без подписантов и даты", () => {
  const c = normalizeContent({ title: "Определение\nо принятии", documentCode: "DC-И-№XXX", date: "2026-01-01", signers: [{ name: "A B", position: "C" }], sections: [{ title: "", html: "<p>x</p>" }] });
  const stored = JSON.parse(templateContent(c));
  assert.equal(stored.title, "Определение\nо принятии");
  assert.equal(stored.signers, undefined);
  assert.equal(stored.date, undefined);
});

test("HTML в текст для поиска и BBCode", () => {
  assert.equal(htmlToText("<p>a &amp; b</p><ol><li>один</li><li>два</li></ol>"), "a & b\nодин\nдва");
  assert.equal(textToHtml(""), "");
});

test("ручной разрыв страницы сохраняется в разделе и в шаблоне", () => {
  const c = normalizeContent({ sections: [{ title: "Первая", html: "<p>a</p>" }, { title: "Вторая", html: "<p>b</p>", newPage: true }] });
  assert.equal(c.sections[0].newPage, undefined);
  assert.equal(c.sections[1].newPage, true);
  assert.equal(JSON.parse(templateContent(c)).sections[1].newPage, true);
});
