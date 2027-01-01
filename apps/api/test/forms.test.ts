import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { formFieldsSchema, readFields, sniffImage, validateAnswers, type FormField } from "../src/forms";
import { formReturnUrl } from "../src/routes/auth.routes";

const field = (over: Partial<FormField> & Pick<FormField, "id" | "type">): FormField => ({
  label: "Вопрос",
  description: "",
  placeholder: "",
  required: false,
  options: [],
  ...over,
});

const UPLOAD = "3f2b8c1e-6a4d-4b7e-9c1a-2d5e8f0a1b3c";

describe("Формы: структура", () => {
  it("вопросу нужен текст, выбору — варианты без повторов", () => {
    assert.equal(formFieldsSchema.safeParse([field({ id: "q_short1", type: "short", label: "" })]).success, false);
    assert.equal(formFieldsSchema.safeParse([field({ id: "q_select", type: "select" })]).success, false);
    assert.equal(formFieldsSchema.safeParse([field({ id: "q_select", type: "select", options: ["Да", "Да"] })]).success, false);
    assert.equal(formFieldsSchema.safeParse([field({ id: "q_select", type: "select", options: ["Да", "Нет"] })]).success, true);
  });

  it("информационный блок не бывает обязательным, варианты остаются только у выбора", () => {
    const parsed = formFieldsSchema.parse([
      field({ id: "info_one", type: "info", label: "", description: "Прочтите правила", required: true }),
      field({ id: "q_short1", type: "short", options: ["лишнее"] }),
    ]);
    assert.equal(parsed[0]!.required, false);
    assert.deepEqual(parsed[1]!.options, []);
  });

  it("одинаковые идентификаторы отклоняются, испорченный JSON читается как пустая форма", () => {
    assert.equal(formFieldsSchema.safeParse([field({ id: "q_same01", type: "short" }), field({ id: "q_same01", type: "long" })]).success, false);
    assert.deepEqual(readFields({ broken: true }), []);
    assert.deepEqual(readFields(null), []);
  });
});

describe("Формы: проверка ответов", () => {
  const fields: FormField[] = [
    field({ id: "info_one", type: "info", description: "Пояснение" }),
    field({ id: "q_name01", type: "short", label: "Имя", required: true }),
    field({ id: "q_about1", type: "long", label: "О себе" }),
    field({ id: "q_age001", type: "number", label: "Возраст" }),
    field({ id: "q_role01", type: "select", label: "Должность", options: ["Судья", "Секретарь"], required: true }),
    field({ id: "q_days01", type: "multiselect", label: "Дни", options: ["Пн", "Вт", "Ср"] }),
    field({ id: "q_photo1", type: "image", label: "Фото" }),
  ];

  it("принимает верные ответы и сохраняет вопрос рядом с ответом", () => {
    const result = validateAnswers(fields, {
      q_name01: "  Odin Shine ",
      q_age001: "21,5",
      q_role01: "Судья",
      q_days01: ["Ср", "Пн", "Пн"],
      q_photo1: UPLOAD,
      лишнее: "не из формы",
    });
    assert.ok(result.ok);
    assert.deepEqual(
      result.answers.map((a) => [a.fieldId, a.label, a.value]),
      [
        ["q_name01", "Имя", "Odin Shine"],
        ["q_about1", "О себе", null],
        ["q_age001", "Возраст", 21.5],
        ["q_role01", "Должность", "Судья"],
        ["q_days01", "Дни", ["Пн", "Ср"]],
        ["q_photo1", "Фото", UPLOAD],
      ],
    );
    assert.deepEqual(result.uploadIds, [UPLOAD]);
  });

  it("сообщает об ошибке по каждому вопросу", () => {
    const result = validateAnswers(fields, {
      q_name01: "   ",
      q_about1: "я".repeat(4001),
      q_age001: "много",
      q_role01: "Прокурор",
      q_days01: ["Пн", "Сб"],
      q_photo1: "не-идентификатор",
    });
    assert.ok(!result.ok);
    assert.deepEqual(Object.keys(result.errors).sort(), ["q_about1", "q_age001", "q_days01", "q_name01", "q_photo1", "q_role01"]);
  });

  it("необязательные вопросы можно пропустить, обязательные — нет", () => {
    const skipped = validateAnswers(fields, { q_name01: "Имя", q_role01: "Секретарь" });
    assert.ok(skipped.ok);
    const missing = validateAnswers(fields, {});
    assert.ok(!missing.ok);
    assert.deepEqual(Object.keys(missing.errors).sort(), ["q_name01", "q_role01"]);
    assert.ok(!validateAnswers(fields, null).ok);
  });
});

describe("Формы: возврат после входа через Discord", () => {
  const env = { PUBLIC_WEB_URL: "https://admin.example.com", FORMS_PUBLIC_URL: "https://forms.example.com" };

  it("возвращает только на страницу формы своего адреса", () => {
    assert.equal(formReturnUrl("https://forms.example.com/zayavka", env), "https://forms.example.com/zayavka");
    assert.equal(formReturnUrl("https://admin.example.com/f/zayavka", env), "https://admin.example.com/f/zayavka");
    assert.equal(formReturnUrl("https://evil.example.org/zayavka", env), null);
    assert.equal(formReturnUrl("https://forms.example.com.evil.org/zayavka", env), null);
    assert.equal(formReturnUrl("https://admin.example.com/staff", env), null);
    assert.equal(formReturnUrl("https://forms.example.com/a/b", env), null);
    assert.equal(formReturnUrl("https://forms.example.com/zayavka?next=//evil.org", env), null);
    assert.equal(formReturnUrl("javascript:alert(1)", env), null);
    assert.equal(formReturnUrl(undefined, env), null);
    assert.equal(formReturnUrl("https://forms.example.com/zayavka", { PUBLIC_WEB_URL: env.PUBLIC_WEB_URL }), null, "без адреса форм — только /f/ панели");
  });
});

describe("Формы: изображения", () => {
  it("формат определяется по сигнатуре, прочее отклоняется", () => {
    const pad = Buffer.alloc(16);
    assert.equal(sniffImage(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pad])), "image/png");
    assert.equal(sniffImage(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), pad])), "image/jpeg");
    assert.equal(sniffImage(Buffer.concat([Buffer.from("GIF89a"), pad])), "image/gif");
    assert.equal(sniffImage(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), pad])), "image/webp");
    assert.equal(sniffImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>")), null);
    assert.equal(sniffImage(Buffer.from("x")), null);
  });
});
