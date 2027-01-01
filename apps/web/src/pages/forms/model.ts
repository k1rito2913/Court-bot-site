import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { EMPTY_TARGET, targetFrom, type Target } from "../../components/DiscordTarget";
import { MOSCOW_TZ } from "../../moscow";

// Элементы формы: вопросы шести видов и информационный блок без ответа.
export type FormFieldType = "short" | "long" | "number" | "select" | "multiselect" | "image" | "info";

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

export const FIELD_TYPES: { value: FormFieldType; label: string; icon: string }[] = [
  { value: "short", label: "Короткий ответ", icon: "M4 12h16" },
  { value: "long", label: "Длинный ответ", icon: "M4 7h16M4 12h16M4 17h10" },
  { value: "number", label: "Число", icon: "M9 4 7 20M17 4l-2 16M4 9h17M3 15h17" },
  { value: "select", label: "Выбор", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" },
  { value: "multiselect", label: "Множественный выбор", icon: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8.5 12.5l2.5 2.5 4.5-5" },
  { value: "image", label: "Изображение", icon: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 16l4.5-4.5L13 16l3-3 4 4M9 9h.01" },
  { value: "info", label: "Информационный блок", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16v-4M12 8h.01" },
];

export const fieldType = (type: FormFieldType) => FIELD_TYPES.find((item) => item.value === type) ?? FIELD_TYPES[0]!;
export const isChoice = (type: FormFieldType): boolean => type === "select" || type === "multiselect";
export const hasPlaceholder = (type: FormFieldType): boolean => type === "short" || type === "long" || type === "number";

export const LIMITS = { label: 200, description: 2000, placeholder: 150, options: 50, option: 100, short: 300, long: 4000, imageBytes: 5 * 1024 * 1024 } as const;

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function newFieldId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `q_${[...bytes].map((byte) => ID_ALPHABET[byte % ID_ALPHABET.length]).join("")}`;
}

// Готовый текст нового элемента: его можно оставить или сразу заменить.
const DEFAULT_TEXT: Record<FormFieldType, { label: string; description: string }> = {
  short: { label: "Ваше имя?", description: "" },
  long: { label: "Расскажите о себе", description: "" },
  number: { label: "Ваш возраст?", description: "" },
  select: { label: "Выберите один вариант", description: "" },
  multiselect: { label: "Выберите подходящие варианты", description: "" },
  image: { label: "Прикрепите изображение", description: "" },
  info: { label: "Обратите внимание", description: "Здесь можно написать пояснение или инструкцию." },
};

const DEFAULT_OPTIONS = ["Вариант 1", "Вариант 2"];

export const newField = (type: FormFieldType): FormField => ({
  id: newFieldId(),
  type,
  ...DEFAULT_TEXT[type],
  placeholder: "",
  required: false,
  options: isChoice(type) ? [...DEFAULT_OPTIONS] : [],
});

// Смена типа: готовый текст меняется на текст нового типа, написанный вручную остаётся.
export function retypeField(field: FormField, type: FormFieldType): Partial<FormField> {
  const was = DEFAULT_TEXT[field.type];
  const next = DEFAULT_TEXT[type];
  return {
    type,
    label: !field.label.trim() || field.label === was.label ? next.label : field.label,
    description: !field.description.trim() || field.description === was.description ? next.description : field.description,
    options: isChoice(type) && !field.options.some((option) => option.trim()) ? [...DEFAULT_OPTIONS] : field.options,
    required: type === "info" ? false : field.required,
  };
}

// Что мешает сохранить элемент. Пусто — всё в порядке.
export function fieldProblem(field: FormField): string | null {
  if (field.type === "info") return field.label.trim() || field.description.trim() ? null : "Добавьте текст блока";
  if (!field.label.trim()) return "Укажите текст вопроса";
  if (!isChoice(field.type)) return null;
  const options = field.options.map((option) => option.trim());
  if (options.filter(Boolean).length === 0) return "Добавьте хотя бы один вариант";
  if (options.some((option) => !option)) return "Заполните или удалите пустые варианты";
  if (new Set(options).size !== options.length) return "Варианты не должны повторяться";
  return null;
}

// Поля в том виде, в каком их принимает сервер.
export const cleanFields = (fields: FormField[]): FormField[] =>
  fields.map((field) => ({
    id: field.id,
    type: field.type,
    label: field.label.trim(),
    description: field.description.trim(),
    placeholder: hasPlaceholder(field.type) ? (field.placeholder ?? "").trim() : "",
    required: field.type === "info" ? false : field.required,
    options: isChoice(field.type) ? field.options.map((option) => option.trim()) : [],
  }));

export const sameFields = (a: FormField[], b: FormField[]): boolean => JSON.stringify(cleanFields(a)) === JSON.stringify(cleanFields(b));

// Что можно сохранить прямо сейчас. Незаполненный элемент не мешает остальным:
// у него остаётся последняя сохранённая версия, а новый подождёт, пока его заполнят.
export function savableFields(fields: FormField[], saved: FormField[]): FormField[] {
  const savedById = new Map(saved.map((field) => [field.id, field]));
  return cleanFields(
    fields.flatMap((field) => {
      if (fieldProblem(field) === null) return [field];
      const last = savedById.get(field.id);
      return last ? [last] : [];
    }),
  );
}

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

// Адрес из названия: латиница, цифры и дефисы.
export function slugify(text: string): string {
  return [...text.toLowerCase()]
    .map((char) => TRANSLIT[char] ?? char)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/, "");
}

export const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,48})[a-z0-9]$/;
export const slugInput = (raw: string): string => raw.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 50);

// Начало публичной ссылки: адрес форм из FORMS_PUBLIC_URL, без него — /f/ на адресе панели.
export const formsBase = (formsUrl: string | null | undefined): string =>
  formsUrl ? formsUrl.replace(/\/+$/, "") : `${window.location.origin}/f`;

export const publicFormUrl = (slug: string, formsUrl: string | null | undefined): string => `${formsBase(formsUrl)}/${slug}`;

export const uploadUrl = (id: string): string => `/api/public/form-uploads/${id}`;

export interface BlockedUser {
  discordUserId: string;
  username: string;
  globalName: string | null;
  avatarUrl: string | null;
}

export interface FormItem {
  id: string;
  title: string;
  slug: string;
  fields: FormField[];
  notifyChannelId: string | null;
  notifyWebhookUrl: string | null;
  notifyText: string | null;
  notifyMentions: string[];
  forumChannelId: string | null;
  forumWebhookUrl: string | null;
  forumText: string | null;
  forumMentions: string[];
  allowAnonymous: boolean;
  blockedUsers: BlockedUser[];
  responseCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FormSummary {
  id: string;
  title: string;
  slug: string;
  questionCount: number;
  responseCount: number;
  lastResponseAt: string | null;
  notify: "bot" | "webhook" | null;
  notifyChannelId: string | null;
  forum: "bot" | "webhook" | null;
  forumChannelId: string | null;
  allowAnonymous: boolean;
  createdAt: string;
}

export type AnswerValue = string | number | string[] | null;

export interface StoredAnswer {
  fieldId: string;
  type: Exclude<FormFieldType, "info">;
  label: string;
  value: AnswerValue;
}

export interface FormResponseItem {
  id: string;
  createdAt: string;
  author: { discordUserId: string | null; name: string | null; username: string | null; avatarUrl: string | null } | null;
  answers: StoredAnswer[];
  deliveryStatus: "NONE" | "PENDING" | "SENT" | "FAILED";
  deliveryError: string | null;
}

export interface FormResponsePage {
  total: number;
  page: number;
  perPage: number;
  items: FormResponseItem[];
}

export function answerText(answer: StoredAnswer): string {
  if (answer.value === null || answer.value === undefined || answer.type === "image") return "";
  return Array.isArray(answer.value) ? answer.value.join(", ") : String(answer.value);
}

// Настройки формы в виде, удобном для правки.
export interface SettingsDraft {
  title: string;
  slug: string;
  notify: Target;
  forum: Target;
  allowAnonymous: boolean;
  blocked: BlockedUser[];
}

export const EMPTY_SETTINGS: SettingsDraft = { title: "", slug: "", notify: EMPTY_TARGET, forum: EMPTY_TARGET, allowAnonymous: false, blocked: [] };

export const settingsFrom = (form: FormItem): SettingsDraft => ({
  title: form.title,
  slug: form.slug,
  notify: targetFrom(
    { channelId: form.notifyChannelId, webhookUrl: form.notifyWebhookUrl, mentions: form.notifyMentions, text: form.notifyText },
    Boolean(form.notifyChannelId || form.notifyWebhookUrl),
  ),
  forum: targetFrom(
    { channelId: form.forumChannelId, webhookUrl: form.forumWebhookUrl, mentions: form.forumMentions, text: form.forumText },
    Boolean(form.forumChannelId || form.forumWebhookUrl),
  ),
  allowAnonymous: form.allowAnonymous,
  blocked: form.blockedUsers,
});

export const settingsPayload = (draft: SettingsDraft) => {
  const bot = (t: Target) => t.enabled && t.mode === "bot";
  const hook = (t: Target) => t.enabled && t.mode === "webhook";
  return {
    title: draft.title.trim(),
    slug: draft.slug,
    notifyChannelId: bot(draft.notify) ? draft.notify.channelId : null,
    notifyWebhookUrl: hook(draft.notify) ? draft.notify.webhookUrl.trim() : null,
    notifyMentions: bot(draft.notify) ? draft.notify.mentions : [],
    notifyText: draft.notify.enabled ? draft.notify.text.trim() || null : null,
    forumChannelId: bot(draft.forum) ? draft.forum.channelId : null,
    forumWebhookUrl: hook(draft.forum) ? draft.forum.webhookUrl.trim() : null,
    forumMentions: bot(draft.forum) ? draft.forum.mentions : [],
    forumText: draft.forum.enabled ? draft.forum.text.trim() || null : null,
    allowAnonymous: draft.allowAnonymous,
    blockedDiscordIds: draft.blocked.map((user) => user.discordUserId),
  };
};

export const sameSettings = (a: SettingsDraft, b: SettingsDraft): boolean => JSON.stringify(settingsPayload(a)) === JSON.stringify(settingsPayload(b));

const base = (serverId: string) => `/api/servers/${serverId}/forms`;

export const useForms = (serverId: string) =>
  useQuery({ queryKey: ["forms", serverId], queryFn: () => api.get<FormSummary[]>(base(serverId)) });

export const useForm = (serverId: string, formId: string | undefined) =>
  useQuery({
    queryKey: ["forms", serverId, formId],
    queryFn: () => api.get<FormItem>(`${base(serverId)}/${formId}`),
    enabled: Boolean(formId),
    retry: false,
  });

export const useFormResponses = (serverId: string, formId: string, page: number, perPage: number, enabled = true) =>
  useQuery({
    queryKey: ["forms", serverId, formId, "responses", page, perPage],
    queryFn: () => api.get<FormResponsePage>(`${base(serverId)}/${formId}/responses?page=${page}&perPage=${perPage}`),
    placeholderData: (previous) => previous,
    refetchInterval: 30_000,
    enabled,
  });

export function plural(value: number, one: string, few: string, many: string): string {
  const mod100 = Math.abs(value) % 100;
  const mod10 = mod100 % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("ru-RU", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: MOSCOW_TZ });
}
