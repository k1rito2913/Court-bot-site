import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { auditSentence, objectHref, type AuditTextItem } from "../src/pages/audit-text";

const links = { serverId: "s1", siteUrl: "https://site.example/" };
const user = { username: "puswa", discordUserId: "700000000000000005" };
const item = (patch: Partial<AuditTextItem>): AuditTextItem => ({ action: "X", entity: "x", entityId: "id1", summary: "", ...patch });

describe("текст записи аудита", () => {
  it("созданный объект становится ссылкой", () => {
    const parts = auditSentence(item({ action: "FORM_CREATED", entity: "form", summary: "Создана форма «444»" }), links);
    assert.deepEqual(parts, ["Создаёт форму ", { kind: "link", label: "444", href: "/s/s1/forms/id1" }]);
  });

  it("удалённая должность ведёт в раздел состава", () => {
    const parts = auditSentence(item({ action: "POSITION_DELETED", entity: "position", summary: "Удалена должность «Секретари»" }), links);
    assert.deepEqual(parts, ["Удаляет должность ", { kind: "link", label: "Секретари", href: "/s/s1/staff" }, " для состава в рабочем пространстве"]);
  });

  it("акт сайта открывается на сайте, удалённый — в реестре", () => {
    assert.equal(objectHref(item({ action: "SITE_DOCUMENT_UPDATED", entity: "document" }), links), "https://site.example/docflow/act/id1");
    assert.equal(objectHref(item({ action: "SITE_DOCUMENT_DELETED", entity: "document" }), links), "https://site.example/registry");
  });

  it("заместитель показывается профилем и правами", () => {
    const parts = auditSentence(
      item({ action: "PERMISSION_GRANTED", entity: "permission", subject: user, after: { role: "DEPUTY_LEADER" }, summary: "Выдан доступ «Заместитель лидера» пользователю puswa — права: Формы, Управление (было «Лидер»)" }),
      links,
    );
    assert.deepEqual(parts, ["Добавляет заместителя ", { kind: "user", user }, " с правами: Формы, Управление"]);
  });

  it("лидер показывается профилем", () => {
    const parts = auditSentence(item({ action: "PERMISSION_GRANTED", entity: "permission", subject: user, after: { role: "LEADER" }, summary: "Выдан доступ «Лидер» пользователю puswa" }), links);
    assert.deepEqual(parts, ["Выдан лидерский доступ ", { kind: "user", user }]);
  });

  it("ордер без кавычек тоже получает ссылку", () => {
    const parts = auditSentence(item({ action: "SITE_WARRANT_ISSUED", entity: "warrant", summary: "Выдан ордер W-1 — Иванов (сайт)" }), links);
    assert.deepEqual(parts, ["Выдаёт ордер ", { kind: "link", label: "W-1 — Иванов", href: "https://site.example/warrants/id1" }]);
  });

  it("неизвестное действие сохраняет исходный текст", () => {
    assert.deepEqual(auditSentence(item({ action: "ROLE_BINDING_UPDATED", entity: "role_binding", summary: "Роли «Судья»: a → b" }), links), ["Роли «Судья»: a → b"]);
  });

  it("без адреса сайта объект остаётся текстом", () => {
    const parts = auditSentence(item({ action: "SITE_DOCUMENT_DELETED", entity: "document", summary: "Удалён акт 12 «Решение»" }), { serverId: "s1", siteUrl: null });
    assert.deepEqual(parts, ["Удаляет документ ", "Решение"]);
  });
});
