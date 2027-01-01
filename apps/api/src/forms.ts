import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";

// Элементы формы: вопросы шести видов и информационный блок без ответа.
export const FORM_FIELD_TYPES = ["short", "long", "number", "select", "multiselect", "image", "info"] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

export const FORM_LIMITS = {
  label: 200,
  description: 2000,
  placeholder: 150,
  options: 50,
  option: 100,
  short: 300,
  long: 4000,
  imageBytes: 5 * 1024 * 1024,
} as const;

export interface FormField {
  id: string;
  type: FormFieldType;
  label: string;
  description: string;
  // Подсказка внутри поля: у короткого и длинного ответа и числа.
  placeholder: string;
  required: boolean;
  options: string[];
}

const CHOICE = new Set<FormFieldType>(["select", "multiselect"]);
const TYPED = new Set<FormFieldType>(["short", "long", "number"]);

const fieldSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/, "Некорректный идентификатор элемента"),
    type: z.enum(FORM_FIELD_TYPES),
    label: z.string().trim().max(FORM_LIMITS.label),
    description: z.string().trim().max(FORM_LIMITS.description).default(""),
    placeholder: z.string().trim().max(FORM_LIMITS.placeholder).default(""),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1, "Вариант не может быть пустым").max(FORM_LIMITS.option)).max(FORM_LIMITS.options).default([]),
  })
  .superRefine((field, issue) => {
    if (field.type === "info") {
      if (!field.label && !field.description) issue.addIssue({ code: "custom", path: ["description"], message: "Добавьте текст информационного блока" });
      return;
    }
    if (!field.label) issue.addIssue({ code: "custom", path: ["label"], message: "Укажите текст вопроса" });
    if (!CHOICE.has(field.type)) return;
    if (field.options.length === 0) issue.addIssue({ code: "custom", path: ["options"], message: "Добавьте хотя бы один вариант" });
    if (new Set(field.options).size !== field.options.length) issue.addIssue({ code: "custom", path: ["options"], message: "Варианты не должны повторяться" });
  })
  .transform((field) => ({
    ...field,
    required: field.type === "info" ? false : field.required,
    placeholder: TYPED.has(field.type) ? field.placeholder : "",
    options: CHOICE.has(field.type) ? field.options : [],
  }));

export const formFieldsSchema = z
  .array(fieldSchema)
  .superRefine((fields, issue) => {
    const seen = new Set<string>();
    fields.forEach((field, index) => {
      if (seen.has(field.id)) issue.addIssue({ code: "custom", path: [index, "id"], message: "Элементы формы повторяются" });
      seen.add(field.id);
    });
  });

// Поля из базы: чужой или устаревший JSON не роняет страницу.
export function readFields(value: unknown): FormField[] {
  const parsed = formFieldsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

// Ссылка вебхука — секрет: в копии для журнала она лежит только зашифрованной.
const sealKey = (secret: string): Buffer => createHash("sha256").update(`form-webhook:${secret}`).digest();

export function sealSecret(value: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sealKey(secret), iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
}

// null — ключ сменился или запись испорчена.
export function openSecret(sealed: string, secret: string): string | null {
  try {
    const [iv, tag, data] = sealed.split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", sealKey(secret), iv!);
    decipher.setAuthTag(tag!);
    return Buffer.concat([decipher.update(data!), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// Копия формы в записи об удалении: всё, кроме ответов.
export interface FormCopy {
  id: string;
  title: string;
  slug: string;
  fields: unknown;
  notifyChannelId: string | null;
  notifyWebhook: string | null;
  notifyText: string | null;
  notifyMentions: unknown;
  forumChannelId: string | null;
  forumWebhook: string | null;
  forumText: string | null;
  forumMentions: unknown;
  allowAnonymous: boolean;
  blockedDiscordIds: string[];
  createdAt: string;
}

export function formCopy(
  form: Omit<FormCopy, "notifyWebhook" | "forumWebhook" | "createdAt"> & { notifyWebhookUrl: string | null; forumWebhookUrl: string | null; createdAt: Date },
  secret: string,
): FormCopy {
  return {
    id: form.id,
    title: form.title,
    slug: form.slug,
    fields: form.fields,
    notifyChannelId: form.notifyChannelId,
    notifyWebhook: form.notifyWebhookUrl ? sealSecret(form.notifyWebhookUrl, secret) : null,
    notifyText: form.notifyText,
    notifyMentions: form.notifyMentions,
    forumChannelId: form.forumChannelId,
    forumWebhook: form.forumWebhookUrl ? sealSecret(form.forumWebhookUrl, secret) : null,
    forumText: form.forumText,
    forumMentions: form.forumMentions,
    allowAnonymous: form.allowAnonymous,
    blockedDiscordIds: form.blockedDiscordIds,
    createdAt: form.createdAt.toISOString(),
  };
}

export function readFormCopy(before: unknown): FormCopy | null {
  const copy = (before as { snapshot?: Partial<FormCopy> } | null)?.snapshot;
  return copy && !Array.isArray(copy) && typeof copy.id === "string" && typeof copy.slug === "string" && typeof copy.title === "string" ? (copy as FormCopy) : null;
}

export const FORM_SLUG =/^[a-z0-9](?:[a-z0-9-]{1,48})[a-z0-9]$/;

export type AnswerValue = string | number | string[] | null;

// Ответ хранится вместе с вопросом: форму после отправки могут переделать.
export interface StoredAnswer {
  fieldId: string;
  type: Exclude<FormFieldType, "info">;
  label: string;
  value: AnswerValue;
}

export type AnswersResult =
  | { ok: true; answers: StoredAnswer[]; uploadIds: string[] }
  | { ok: false; errors: Record<string, string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUIRED = "Обязательное поле";

// Проверка ответов по текущим вопросам формы. Лишние ключи отбрасываются.
export function validateAnswers(fields: FormField[], raw: unknown): AnswersResult {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const errors: Record<string, string> = {};
  const answers: StoredAnswer[] = [];
  const uploadIds: string[] = [];

  for (const field of fields) {
    if (field.type === "info") continue;
    const given = input[field.id];
    const fail = (message: string) => void (errors[field.id] = message);
    const push = (value: AnswerValue) => answers.push({ fieldId: field.id, type: field.type as StoredAnswer["type"], label: field.label, value });

    switch (field.type) {
      case "short":
      case "long": {
        const text = typeof given === "string" ? given.trim() : "";
        const max = field.type === "short" ? FORM_LIMITS.short : FORM_LIMITS.long;
        if (given !== undefined && given !== null && typeof given !== "string") fail("Ожидается текст");
        else if (!text && field.required) fail(REQUIRED);
        else if (text.length > max) fail(`Не длиннее ${max} символов`);
        else push(text || null);
        break;
      }
      case "number": {
        const empty = given === undefined || given === null || given === "";
        const value = typeof given === "number" ? given : typeof given === "string" && given.trim() ? Number(given.trim().replace(",", ".")) : NaN;
        if (empty) field.required ? fail(REQUIRED) : push(null);
        else if (!Number.isFinite(value) || Math.abs(value) > 1e15) fail("Введите число");
        else push(value);
        break;
      }
      case "select": {
        const value = typeof given === "string" ? given : "";
        if (!value) field.required ? fail(REQUIRED) : push(null);
        else if (!field.options.includes(value)) fail("Выберите вариант из списка");
        else push(value);
        break;
      }
      case "multiselect": {
        const list = Array.isArray(given) ? [...new Set(given.filter((item): item is string => typeof item === "string"))] : [];
        if (given !== undefined && given !== null && !Array.isArray(given)) fail("Выберите варианты из списка");
        else if (list.some((item) => !field.options.includes(item))) fail("Выберите варианты из списка");
        else if (list.length === 0 && field.required) fail(REQUIRED);
        else push(field.options.filter((option) => list.includes(option)));
        break;
      }
      case "image": {
        const value = typeof given === "string" ? given : "";
        if (!value) field.required ? fail("Прикрепите изображение") : push(null);
        else if (!UUID.test(value) || uploadIds.includes(value)) fail("Изображение не загружено, прикрепите его ещё раз");
        else {
          uploadIds.push(value);
          push(value);
        }
        break;
      }
    }
  }

  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, answers, uploadIds };
}

// Ответ строкой: для Discord и предпросмотра в списке.
export function answerText(answer: Pick<StoredAnswer, "type" | "value">): string {
  const { value } = answer;
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (answer.type === "image") return "";
  return String(value);
}

export type ImageMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

// Формат по сигнатуре файла: заголовку и расширению не верим.
export function sniffImage(bytes: Buffer): ImageMime | null {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  const head = bytes.toString("ascii", 0, 6);
  if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  return null;
}
