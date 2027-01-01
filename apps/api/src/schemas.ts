import { DEPUTY_PERMISSIONS, DOCUMENT_STYLE_IDS, HEARING_PLACE_VALUES, MAX_LAYOUT_LENGTH, docflowNoteError } from "@court/core";
import { z } from "zod";
import { NOTE_ALIGNS, NOTE_WIDTHS } from "@court/db";
import { CASE_TITLE_MAX, DISCORD_ID_MESSAGE, DISCORD_ID_PATTERN, EXTERNAL_NAME_MAX, STATUS_NAME_MAX } from "@court/shared";
import { FORM_SLUG } from "./forms";

export type JsonObject = { [key: string]: JsonValue };
export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
const jsonObject: z.ZodType<JsonObject> = z.lazy(() =>
  z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.any()), jsonObject]),
  ),
) as z.ZodType<JsonObject>;

const discordId = z.string().regex(DISCORD_ID_PATTERN, DISCORD_ID_MESSAGE);
const discordWebhook = z
  .string()
  .trim()
  .regex(
    /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[\w-]{20,}$/,
    "Ссылка вебхука вида https://discord.com/api/webhooks/…",
  );
// Только http(s).
const httpUrl = z.url({ protocol: /^https?$/, message: "Ссылка должна начинаться с http:// или https://" });

// Boolean("false") === true, поэтому не coerce.
const queryBoolean = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1")
  .optional();

export const serverParams = z.object({ serverId: z.uuid() });
export const idParams = z.object({ serverId: z.uuid(), id: z.uuid() });
export const memberParams = z.object({ serverId: z.uuid(), memberId: z.uuid() });
export const caseMemberParams = z.object({
  serverId: z.uuid(),
  id: z.uuid(),
  memberId: z.uuid(),
});

export const casesQuery = z.object({
  search: z.string().trim().max(200).optional(),
  statusId: z.uuid().optional(),
  memberId: z.uuid().optional(),
  section: z.string().trim().min(1).max(100).optional(),
  author: z.string().trim().max(120).optional(),
  overdue: queryBoolean,
  sort: z.enum(["title", "lastActivityAt", "discoveredAt"]).default("lastActivityAt"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(200).default(25),
});

export const createCaseBody = z.object({
  title: z.string().trim().min(1).max(CASE_TITLE_MAX),
  url: httpUrl,
  statusId: z.uuid().optional(),
  authorExternalName: z.string().trim().max(EXTERNAL_NAME_MAX).optional(),
});

export const updateCaseBody = z
  .object({
    title: z.string().trim().min(1).max(CASE_TITLE_MAX),
    url: httpUrl,
  })
  .partial()
  .strict();

export const createPositionBody = z.object({
  name: z.string().trim().min(1).max(STATUS_NAME_MAX),
  description: z.string().trim().max(500).optional(),
  sortOrder: z.number().int().optional(),
  displayOptions: jsonObject.optional(),
});

export const updatePositionBody = createPositionBody.partial();

export const reorderBody = z.object({ orderedIds: z.array(z.uuid()).min(1) });

export const memberReorderBody = z.object({ orderedIds: z.array(z.uuid()).max(500) });

export const addMemberBody = z
  .object({
    discordUserId: discordId.optional(),
    username: z.string().trim().min(2).max(32).optional(),
    displayName: z.string().trim().max(100).optional(),
    forumUsername: z.string().trim().max(64).optional(),
  })
  .refine((v) => v.discordUserId || v.username, {
    message: "Укажите Discord ID или username",
  });

export const memberStatusBody = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED", "DISMISSED"]),
});

export const updateMemberBody = z.object({
  forumUsername: z.string().trim().max(64).nullable().optional(),
  displayName: z.string().trim().max(100).nullable().optional(),
  passportNumber: z.string().trim().max(50).nullable().optional(),
});

export const muteRemindersBody = z.object({
  minutes: z.number().int().min(5).max(525_600),
});

const statusStage = z.enum(["NEW", "IN_PROGRESS", "DONE"]);

// Остальные свойства статуса выводятся из этапа и порядка.
export const statusBody = z.object({
  name: z.string().trim().min(1).max(60),
  stage: statusStage.default("IN_PROGRESS"),
});

export const statusUpdateBody = z.object({
  name: z.string().trim().min(1).max(60).optional(),
});

export const statusReorderBody = z.object({
  items: z.array(z.object({ id: z.uuid(), stage: statusStage })).min(1).max(200),
});

const assignmentRole = z.enum(["PRESIDING", "PANEL_JUDGE", "SECRETARY", "JUDGE"]);

export const assignBody = z.object({
  memberId: z.uuid(),
  role: assignmentRole.default("PRESIDING"),
});

export const replaceAssignmentBody = z.object({
  memberId: z.uuid(),
  role: assignmentRole.default("PRESIDING"),
  replacesMemberId: z.uuid().optional(),
  expectedMemberRole: assignmentRole.nullable().optional(),
});

export const changeStatusBody = z.object({ statusId: z.uuid() });

export const bulkCaseUpdateBody = z.object({
  caseIds: z.array(z.uuid()).min(1).max(200),
  statusId: z.uuid().optional(),
  isOverdue: z.boolean().optional(),
}).refine((value) => value.statusId !== undefined || value.isOverdue !== undefined, {
  message: "Необходимо указать хотя бы одно изменение",
});

export const parserConfigBody = z.object({
  // Без названия и адреса форума их берём со страницы раздела.
  name: z.string().trim().min(1).max(100).optional(),
  adapter: z.string().trim().min(1).max(50).default("xenforo-html"),
  baseUrl: z.url().optional(),
  sectionUrl: z.url(),
  intervalSeconds: z.number().int().min(60).max(86_400).default(300),
  isEnabled: z.boolean().default(false),
  selectors: z.record(z.string(), z.string()).optional(),
  maxPages: z.number().int().min(1).max(20).default(3),
  threadMaxPages: z.number().int().min(1).max(20).default(3),
  includeSticky: z.boolean().default(true),
  addToCases: z.boolean().default(true),
  requestTimeoutMs: z.number().int().min(1_000).max(60_000).default(15_000),
  userAgent: z.string().trim().max(200).optional(),
  displayName: z.string().trim().max(100).optional(),
  instance: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
  notifyEnabled: z.boolean().default(true),
  notifyChannelId: discordId.nullable().optional(),
  notifyWebhookUrl: discordWebhook.nullable().optional(),
  notifyText: z.string().trim().max(1000).nullable().optional(),
  forumChannelId: discordId.nullable().optional(),
  forumWebhookUrl: discordWebhook.nullable().optional(),
  forumText: z.string().trim().max(1000).nullable().optional(),
  forumMentions: z.array(z.string().regex(/^(role|user):\d{17,20}$/)).optional(),
  notifyMentions: z.array(z.string().regex(/^(role|user):\d{17,20}$/)).optional(),
});

const mention = z.string().regex(/^(role|user):\d{17,20}$/);

// Форма: название, адрес, куда уходят ответы и кто может заполнять.
export const formBody = z.object({
  title: z.string().trim().min(1, "Укажите название формы").max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(FORM_SLUG, "Адрес: от 3 до 50 символов — латинские буквы, цифры и дефис"),
  notifyChannelId: discordId.nullable().optional(),
  notifyWebhookUrl: discordWebhook.nullable().optional(),
  notifyText: z.string().trim().max(1000).nullable().optional(),
  notifyMentions: z.array(mention).max(20).optional(),
  forumChannelId: discordId.nullable().optional(),
  forumWebhookUrl: discordWebhook.nullable().optional(),
  forumText: z.string().trim().max(1000).nullable().optional(),
  forumMentions: z.array(mention).max(20).optional(),
  allowAnonymous: z.boolean().optional(),
  blockedDiscordIds: z
    .array(discordId)
    .max(500)
    .transform((ids) => [...new Set(ids)])
    .optional(),
});

export const notificationSettingBody = z.object({
  channelId: discordId.nullable(),
  channelKind: z.enum(["TEXT", "FORUM"]).default("TEXT"),
  isEnabled: z.boolean(),
  mentions: z.array(z.string().regex(/^(role|user):\d{17,20}$/)).default([]),
  webhookUrl: discordWebhook.nullable().optional(),
  text: z.string().trim().max(1000).nullable().optional(),
});

export const serverSettingsBody = z.object({
  defaultDeadlineHours: z.number().int().min(1).max(720).optional(),
  deadlineWarningHours: z.number().int().min(0).max(720).optional(),
  deadlineEscalationHours: z.number().int().min(1).max(720).optional(),
  allowAssignOutsideStaff: z.boolean().optional(),
  staleReminderHours: z.number().int().min(1).max(720).optional(),
  staleRepeatHours: z.number().int().min(1).max(720).optional(),
  channelMoveLock: z.boolean().optional(),
  lockedCategoryIds: z.array(discordId).max(100).optional(),
});

export const channelBindingBody = z.object({
  channelId: discordId.nullable(),
  channelKind: z.enum(["TEXT", "FORUM"]).default("TEXT"),
  webhookUrl: discordWebhook.nullable().optional(),
});

export const roleBindingBody = z.object({ roleIds: z.array(discordId).max(10) });

export const permissionBody = z.object({
  discordUserId: discordId,
  role: z.enum(["LEADER", "DEPUTY_LEADER"]),
  permissions: z.array(z.enum(DEPUTY_PERMISSIONS)).max(DEPUTY_PERMISSIONS.length).optional(),
});

export const deputyPermissionsBody = z.object({
  permissions: z.array(z.enum(DEPUTY_PERMISSIONS)).max(DEPUTY_PERMISSIONS.length),
});

export const partyBody = z.object({
  displayName: z.string().trim().min(1).max(120),
  discordUserId: z
    .string()
    .regex(/^\d{17,20}$/, "Discord ID состоит из 17–20 цифр")
    .nullish(),
});

// Заседание одним запросом.
export const hearingBody = z.object({
  hearingAt: z.string().min(1),
  hearingPlace: z.enum(HEARING_PLACE_VALUES, { message: "Укажите место проведения заседания" }),
  isOpen: z.boolean().optional(),
  presidingMemberId: z.uuid().nullish(),
  panelMemberIds: z.array(z.uuid()).max(10).optional(),
  secretaryMemberIds: z.array(z.uuid()).max(10).optional(),
  plaintiffs: z.array(partyBody).max(10).optional(),
  prosecutor: partyBody.nullish(),
  defendants: z.array(partyBody).max(10).optional(),
});


const noteText = z.string().superRefine((text, ctx) => {
  const error = docflowNoteError(text);
  if (error) ctx.addIssue({ code: "custom", message: error });
});

const docflowNodeOptions = z.object({
  templateId: z.string().uuid().nullable().optional(),
  createTemplate: z.boolean().optional(),
  documentType: z.string().trim().max(80).optional(),
  posX: z.number().finite().nullable().optional(),
  posY: z.number().finite().nullable().optional(),
});

export const docflowNodeBody = z.discriminatedUnion("kind", [
  docflowNodeOptions.extend({ kind: z.literal("GROUP"), title: noteText.optional() }),
  docflowNodeOptions.extend({ kind: z.literal("DOCUMENT"), title: z.string().trim().max(200).optional() }),
]);

export const docflowNodePatch = z.object({
  title: noteText.optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().optional(),
  templateId: z.string().uuid().nullable().optional(),
  posX: z.number().finite().nullable().optional(),
  posY: z.number().finite().nullable().optional(),
  width: z.number().int().refine((v) => (NOTE_WIDTHS as readonly number[]).includes(v), "Неизвестная ширина").nullable().optional(),
  textAlign: z.enum(NOTE_ALIGNS).nullable().optional(),
  copyEnabled: z.boolean().optional(),
});

export const docflowLayoutBody = z.object({
  reset: z.boolean().optional(),
  positions: z.array(z.object({ id: z.string(), x: z.number().finite(), y: z.number().finite() })).max(500).optional(),
});

export const docflowEdgeBody = z.object({
  sourceId: z.string().uuid(),
  targetId: z.string().uuid(),
  sourceHandle: z.enum(["top", "right", "bottom", "left"]).optional(),
  targetHandle: z.enum(["top", "right", "bottom", "left"]).optional(),
});

export const docflowTemplateBody = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  documentType: z.string().trim().min(1).max(80),
  style: z.string().trim().max(40),
  content: z.string().max(200_000),
});

export const docflowTemplatePatch = docflowTemplateBody.partial();

// Свой шаблон листа.
const sheetDesignName = z.string().trim().min(1, "Укажите название шаблона").max(120);
export const sheetDesignBody = z.object({ name: sheetDesignName });
export const sheetDesignPatch = z.object({
  name: sheetDesignName.optional(),
  // Суд шаблона: чья печать ставится и кому из судей шаблон доступен.
  base: z.enum(DOCUMENT_STYLE_IDS).optional(),
  layout: z.string().max(MAX_LAYOUT_LENGTH, "Шаблон слишком большой: уменьшите изображения").optional(),
});
