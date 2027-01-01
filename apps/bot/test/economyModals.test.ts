import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  PAROLE_FIELD,
  PAROLE_MODAL_PREFIX,
  REHABILITATION_FIELD,
  REHABILITATION_MODAL_PREFIX,
  buildParoleModal,
  buildRehabilitationModal,
} from "../src/lib/economyModals";

const fieldIds = (modal: ReturnType<typeof buildParoleModal>): string[] =>
  (modal.toJSON().components as { component?: { custom_id?: string } }[]).map(
    (label) => label.component?.custom_id ?? "",
  );

describe("Модальное окно юридической реабилитации ( §12)", () => {
  const modal = buildRehabilitationModal();

  it("содержит все поля из задания и ровно в том порядке", () => {
    assert.deepEqual(fieldIds(modal), [
      REHABILITATION_FIELD.subjectNickname,
      REHABILITATION_FIELD.subjectPassport,
      REHABILITATION_FIELD.amount,
      REHABILITATION_FIELD.documentUrl,
    ]);
  });

  it("custom_id совпадает с префиксом, по которому ловится ответ", () => {
    assert.equal(modal.toJSON().custom_id, REHABILITATION_MODAL_PREFIX);
  });

  it("все поля формы обязательны", () => {
    const components = modal.toJSON().components as { component?: { required?: boolean } }[];

    assert.deepEqual(
      components.map((c) => c.component?.required),
      [true, true, true, true],
    );
  });
});

describe("Модальное окно УДО ( §13)", () => {
  const modal = buildParoleModal();

  it("содержит все поля из задания", () => {
    assert.deepEqual(fieldIds(modal), [
      PAROLE_FIELD.subjectNickname,
      PAROLE_FIELD.subjectPassport,
      PAROLE_FIELD.articles,
      PAROLE_FIELD.amount,
      PAROLE_FIELD.documentUrl,
    ]);
  });

  it("укладывается в лимит Discord", () => {
    assert.ok((modal.toJSON().components as unknown[]).length <= 5);
  });

  it("custom_id совпадает с префиксом", () => {
    assert.equal(modal.toJSON().custom_id, PAROLE_MODAL_PREFIX);
  });

  it("ссылка на заявление обязательна", () => {
    const components = modal.toJSON().components as { component?: { required?: boolean } }[];

    assert.equal(components.at(-1)?.component?.required, true);
  });
});
