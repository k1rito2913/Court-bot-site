import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { buildFormResponseEmbeds, type FormResponseView } from "../src/forms";

const view = (answers: FormResponseView["answers"]): FormResponseView => ({
  formTitle: "Заявка",
  authorName: "Test",
  authorUserName: "Test123",
  authorDiscordId: null,
  authorAvatarUrl: null,
  createdAt: new Date("2026-11-16T12:00:00Z"),
  answers,
});

const json = (answers: FormResponseView["answers"]) => buildFormResponseEmbeds(view(answers)).map((container) => container.toJSON());

describe("Ответ на форму в Components V2", () => {
  it("пропускает вопросы без ответа и сериализует текст как TextDisplay", () => {
    const [container] = json([
      { label: "Ваше имя?", text: "Test Test" },
      { label: "Ваш возраст?", text: "" },
      { label: "Комментарий", text: "   " },
      { label: "Скриншот", text: "", imageUrl: null },
    ]);
    assert.deepEqual(container?.components, [
      { type: 10, content: "## Заявка" },
      { type: 14, divider: true, spacing: 1 },
      { type: 10, content: "**Автор:** Без авторизации" },
      { type: 10, content: "**Ваше имя?**\nTest Test" },
    ]);
  });

  it("добавляет фото в MediaGallery и сохраняет ссылку в тексте ответа", () => {
    const [container] = json([{ label: "Скриншот", text: "", imageUrl: "https://panel.example/api/public/form-uploads/1" }]);
    assert.deepEqual(container?.components.slice(3), [
      { type: 10, content: "**Скриншот**\n[Открыть изображение](https://panel.example/api/public/form-uploads/1)" },
      { type: 12, items: [{ media: { url: "https://panel.example/api/public/form-uploads/1" } }] },
    ]);
  });

  it("оставляет фото в галерее, если ссылка уже не помещается в текст", () => {
    const url = "https://panel.example/" + "a".repeat(150);
    const [container] = json([{ label: "Вопрос", text: "я".repeat(3800) }, { label: "Фото", text: "", imageUrl: url }]);
    const data = container!.components;
    const content = data.filter((part) => part.type === 10).map((part) => part.content).join("");
    assert.doesNotMatch(content, /Открыть изображение|\*\*Фото/);
    assert.match(content, /-# _Ответ показан не полностью — весь текст в панели\._/);
    assert.deepEqual(data.at(-1), { type: 12, items: [{ media: { url } }] });
  });

  it("показывает автора как упоминание с именем пользователя", () => {
    const [container] = buildFormResponseEmbeds({ ...view([]), authorDiscordId: "222222222222222222" });
    assert.equal(container?.toJSON().components[0]?.type, 10);
    assert.match((container?.toJSON().components[2] as { content: string }).content, /<@222222222222222222> `Test123`/);
  });

  it("ограничивает суммарный текст 4000 символами и сохраняет сигнал усечения", () => {
    const [container] = buildFormResponseEmbeds(view(Array.from({ length: 60 }, (_, index) => ({ label: `Вопрос ${index}`, text: "длинный ответ ".repeat(80) }))));
    const components = container!.toJSON().components;
    const text = components.filter((component) => component.type === 10).map((component) => (component as { content: string }).content);
    assert.equal(text.reduce((sum, item) => sum + item.length, 0) <= 4000, true);
    assert.equal(components.length <= 40, true);
    assert.match(text.join(""), /Ответ показан не полностью — весь текст в панели/);
  });

  it("ограничивает галерею десятью https изображениями", () => {
    const [container] = buildFormResponseEmbeds(view(Array.from({ length: 12 }, (_, index) => ({ label: `Фото ${index}`, text: "есть", imageUrl: `https://example.com/${index}.png` }))));
    const gallery = container!.toJSON().components.find((component) => component.type === 12) as { items: unknown[] };
    assert.equal(gallery.items.length, 10);
  });
});
