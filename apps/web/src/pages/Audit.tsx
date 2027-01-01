import { usePageTitle } from "../api/url-state";
import { DatePicker } from "@court/ui";
import { UserChip } from "@court/ui/user-chip";
import { todayIso } from "../components/doc/sheet";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useInvalidate, useMe } from "../api/hooks";
import { useToast } from "../components/Toast";
import { Button, EmptyState, ErrorState, FilterBar, LoadingState, Modal, PageHeader, Tag, feed } from "../components/ui";
import { DiscordObjects } from "./Recovery";
import { auditSentence, type AuditLinks, type AuditUser } from "./audit-text";
import { MOSCOW_TZ, moscowDayEnd, moscowDayKey, moscowDayStart } from "../moscow";

export type Category = "create" | "update" | "delete" | "restore";

export interface RestoreInfo {
  available: boolean;
  reason: string | null;
  scope: string | null;
  restored: { auditId: string | null; at: string | null; actor: { username: string; globalName: string | null; discordUserId?: string; avatarUrl?: string | null } | null } | null;
  revertOf: string | null;
}

export interface AuditItem {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  summary: string | null;
  actorRole: string | null;
  origin: string;
  createdAt: string;
  editedAt: string | null;
  actor: { username: string; globalName: string | null; discordUserId: string; avatarUrl?: string | null } | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  subject?: AuditUser | null;
  restore: RestoreInfo | null;
}

export type AuditPage = { total: number; page: number; perPage: number; items: AuditItem[] };

const ROLE_LABEL: Record<string, string> = {
  LEADER: "Лидер",
  DEPUTY_LEADER: "Заместитель лидера",
  JUDGE: "Судья",
  SECRETARY: "Секретарь",
};

const ACTION_LABEL: Record<string, string> = {
  SITE_DOCUMENT_UPDATED: "Изменён акт на сайте",
  SITE_WARRANT_EXPIRED: "Истёк срок ордера",
  ECONOMY_CLAIM_REVERSED: "Отменено начисление",
  "submission.create": "Оформлена заявка",
  PARSER_CASES_IMPORTED: "Итог разбора форума",
  APP_DOCUMENT_FEED_CHANGED: "Изменена лента документов",
  APPROVAL_CONFIRMED: "Решение подтверждено",
  APPROVAL_REJECTED: "Решение отклонено",
  MEMBER_POSITION_REMOVED: "Сотрудник снят с должности",
  MEMBER_HONORABLE_GRANTED: "Присвоен статус «Достопочтенный»",
  MEMBER_HONORABLE_REVOKED: "Снят статус «Достопочтенный»",
  MEMBER_SIGNATURE_UPLOADED: "Загружена подпись сотрудника",
  MEMBER_SIGNATURE_REMOVED: "Убрана подпись сотрудника",
  CASE_COLLEGIAL_SET: "Изменён коллегиальный состав",
  CASE_SECRETARY_SET: "Назначен секретарь заседания",
  CASE_HEARING_PLACE_SET: "Изменено место заседания",
  CASE_HEARING_PARTIES_UPDATED: "Обновлены стороны заседания",
  CASE_HEARING_SCHEDULED: "Назначено заседание на сайте",
  CASE_HEARING_CANCELLED: "Заседание отменено на сайте",
  CASE_STATUS_APPROVAL_REQUESTED: "Запрошено подтверждение статуса",
  SITE_SESSION_REVOKED: "Выход с сайта",
  SITE_PERSON_CREATED: "Создана карточка «Досье»",
  SITE_PERSON_UPDATED: "Изменена карточка «Досье»",
  SITE_WARRANT_ISSUED: "Выдан ордер",
  SITE_WARRANT_UPDATED: "Изменён ордер",
  SITE_SETTINGS_UPDATED: "Изменены реквизиты суда",
  SITE_SEAL_UPLOADED: "Загружена личная печать",
  SITE_SEAL_RESET: "Возвращена стандартная печать",
  SITE_SIGNATURE_UPLOADED: "Загружена подпись на сайте",
  SITE_SIGNATURE_REMOVED: "Убрана подпись на сайте",
  SITE_MOTION_FILED: "Подано ходатайство",
  SITE_MOTION_RESOLVED: "Принято решение по ходатайству",
  SITE_EVIDENCE_ADDED: "Приобщено доказательство",
  SITE_EVIDENCE_UPDATED: "Изменено доказательство",
  SITE_STAFF_POSITION_SET: "Изменена должность на сайте",
  SITE_CASE_PRESIDING_SET: "Изменён председательствующий",
  SITE_TEMPLATE_CREATED: "Создан шаблон сайта",
  SITE_TEMPLATE_UPDATED: "Изменён шаблон сайта",
  SITE_CASE_PARTY_ADDED: "Добавлен участник обращения",
  SITE_CASE_PARTY_UPDATED: "Изменён участник обращения",
  CHANNEL_MOVED: "Перемещение канала",
  CHANNEL_BOUND: "Назначен канал",
  CHANNEL_UNBOUND: "Убран канал",
  PERMISSION_GRANTED: "Выдан доступ к панели",
  PERMISSION_UPDATED: "Изменены права заместителя",
  PERMISSION_REVOKED: "Снят доступ к панели",
  TEMPLATE_CREATED: "Создан шаблон",
  TEMPLATE_UPDATED: "Изменён шаблон",
  TEMPLATE_DELETED: "Удалён шаблон",
  STATUS_CREATED: "Создан статус обращения",
  STATUS_UPDATED: "Изменён статус обращения",
  REMINDERS_MUTED: "Напоминания приостановлены",
  REMINDERS_UNMUTED: "Напоминания возобновлены",
  POSITION_MEMBERS_REORDERED: "Изменён порядок в должности",
  MEMBER_ADDED: "Сотрудник добавлен",
  MEMBER_RESTORED: "Сотрудник возвращён в состав",
  MEMBER_STATUS_CHANGED: "Изменён статус сотрудника",
  MEMBER_STATUS_RESTORED: "Отменена смена статуса",
  MEMBER_DELETED: "Сотрудник удалён из состава",
  MEMBER_UNDELETED: "Сотрудник возвращён в «Уволенные»",
  ECONOMY_SETTINGS_UPDATED: "Изменены настройки экономики",
  ECONOMY_PRICE_UPDATED: "Изменена цена услуги",
  ECONOMY_PRICE_CLOSED: "Цена услуги закрыта",
  ECONOMY_CLAIM_ACCRUED: "Начисление по заявке",
  ECONOMY_BONUS_PAID: "Выплачена премия",
  DOCFLOW_NODE_CREATED: "Создан узел документооборота",
  DOCFLOW_NODE_UPDATED: "Изменён узел документооборота",
  DOCFLOW_NODE_DELETED: "Удалён узел документооборота",
  DOCFLOW_NODE_RESTORED: "Восстановлен узел документооборота",
  DOCFLOW_EDGE_CREATED: "Создана связь в документообороте",
  DOCFLOW_EDGE_DELETED: "Удалена связь в документообороте",
  DOCFLOW_EDGE_RESTORED: "Восстановлена связь в документообороте",
  BOT_MESSAGE_DELETED: "Удалено сообщение бота",
  BOT_INTERACTION: "Действие в Discord-боте",
  TEMPLATE_RESTORED: "Восстановлен шаблон",
  AUDIT_ENTRY_DELETED: "Удалена запись журнала",
  AUDIT_ENTRY_EDITED: "Исправлена запись журнала",
  AUDIT_ENTRY_RESTORED: "Возвращена запись журнала",
  BONUS_PAYOUT_PUBLISHED: "Список на премии опубликован",
  BONUS_PAYOUT_UNPUBLISHED: "Список на премии снят с публикации",
  BONUS_PAYOUT_UPDATED: "Изменён список на премии",
  BONUS_PAYOUT_DELETED: "Удалён список на премии",
  BONUS_PAYOUT_RESTORED: "Восстановлен список на премии",
  REPORT_DELETED: "Удалён отчёт статистики",
  REPORT_RESTORED: "Восстановлен отчёт статистики",
  PERMISSION_RESTORED: "Возвращён доступ к панели",
  ECONOMY_PRICE_RESTORED: "Цена услуги снова действует",
  CASE_ASSIGNMENT_RESTORED: "Сотрудник возвращён в обращение",
  SITE_DOCUMENT_CREATED: "Акт внесён в реестр",
  SITE_DOCUMENT_DELETED: "Удалён акт на сайте",
  SITE_DOCUMENT_RESTORED: "Восстановлен акт на сайте",
  SITE_PERSON_DELETED: "Удалена карточка «Досье»",
  SITE_PERSON_RESTORED: "Восстановлена карточка «Досье»",
  SITE_WARRANT_DELETED: "Удалён ордер на сайте",
  SITE_WARRANT_RESTORED: "Восстановлен ордер на сайте",
  SITE_TEMPLATE_DELETED: "Удалён шаблон сайта",
  SITE_TEMPLATE_RESTORED: "Восстановлен шаблон сайта",
  SITE_EVIDENCE_REMOVED: "Удалено доказательство",
  SITE_EVIDENCE_RESTORED: "Восстановлено доказательство",
  SITE_CASE_PARTY_REMOVED: "Удалён участник обращения",
  SITE_CASE_PARTY_RESTORED: "Восстановлен участник обращения",
  BONUS_SHARE_ISSUED: "Премия отмечена выданной",
  BONUS_SHARE_UNISSUED: "Снята отметка о выдаче премии",
  DISCORD_OBJECT_RESTORED: "Восстановлен объект Discord",
  DISCORD_COMMANDS_RESYNC: "Перерегистрация команд бота",
  CASE_CREATED: "Создано обращение",
  CASE_UPDATED: "Изменено обращение",
  CASE_STATUS_CHANGED: "Изменён статус обращения",
  CASE_ASSIGNED: "Назначен исполнитель обращения",
  CASE_REASSIGNED: "Обращение передано",
  CASE_UNASSIGNED: "Исполнитель снят с обращения",
  CASE_HEARING_SET: "Назначено заседание",
  CASE_HEARING_CLEARED: "Заседание отменено",
  CASE_CARD_PUBLISHED: "Опубликована карточка обращения",
  CASES_BULK_UPDATED: "Массовое изменение обращений",
  APP_WATERMARK_TOGGLED: "Изменён водяной знак",
  SERVER_ENVIRONMENT_RENAMED: "Переименовано окружение",
  CASE_DELETED: "Удалено обращение",
  CASE_RESTORED: "Восстановлено обращение",
  STATUS_DELETED: "Удалён статус обращения",
  STATUSES_REORDERED: "Изменён порядок статусов",
  SERVER_SETTINGS_UPDATED: "Изменены настройки сервера",
  NOTIFICATION_SETTING_UPDATED: "Изменено уведомление",
  NOTIFICATION_CHANNEL_REMOVED: "Убран канал уведомления",
  NOTIFICATIONS_CHANNEL_SET_ALL: "Канал для всех уведомлений",
  ROLE_BINDING_UPDATED: "Изменены роли",
  ROLE_BINDING_REMOVED: "Убраны роли",
  POSITION_CREATED: "Создана должность",
  POSITION_UPDATED: "Изменена должность",
  POSITION_DELETED: "Удалена должность",
  POSITIONS_REORDERED: "Изменён порядок должностей",
  MEMBER_UPDATED: "Изменены данные сотрудника",
  MEMBER_REMOVED: "Сотрудник выведен из состава",
  REPORT_PUBLISHED: "Опубликован отчёт статистики",
  REPORT_REPUBLISHED: "Отчёт статистики опубликован снова",
  REPORT_UNPUBLISHED: "Отчёт статистики снят с публикации",
  REPORT_UPDATED: "Изменён отчёт статистики",
  SITE_DOCUMENT_VOIDED: "Аннулирован акт на сайте",
  "submission.delete": "Заявка снята с учёта",
  "submission.amount.update": "Изменена сумма заявки",
  PARSER_ADDED: "Добавлен парсер",
  PARSER_UPDATED: "Изменён парсер",
  PARSER_ENABLED: "Парсер включён",
  PARSER_DISABLED: "Парсер выключен",
  PARSER_DELETED: "Удалён парсер",
  PARSER_TESTED: "Проверка парсера",
  PARSER_RUN_REQUESTED: "Ручной запуск парсера",
  FORM_CREATED: "Создана форма",
  FORM_UPDATED: "Изменены настройки формы",
  FORM_FIELDS_UPDATED: "Изменены вопросы формы",
  FORM_DELETED: "Удалена форма",
  FORM_RESTORED: "Восстановлена форма",
  FORM_RESPONSE_DELETED: "Удалён ответ на форму",
  FORM_RESPONSE_RESENT: "Ответ на форму отправлен повторно",
  SYSTEM_LOGS_CLEARED: "Очищен системный журнал",
};

const ENTITY_LABEL: Record<string, string> = {
  docflow: "Документооборот",
  template: "Шаблон",
  templates: "Шаблоны",
  member: "Сотрудник",
  members: "Сотрудники",
  position: "Должность",
  positions: "Должности",
  discord: "Discord",
  discord_message: "Сообщение бота",
  channel: "Канал Discord",
  case: "Обращение",
  cases: "Обращения",
  status: "Статус обращения",
  statuses: "Статусы обращений",
  permission: "Доступ к панели",
  permissions: "Доступ к панели",
  access: "Доступ к панели",
  economy: "Экономика",
  settings: "Настройки",
  parser: "Парсер форума",
  form: "Формы",
  notifications: "Уведомления",
  reminders: "Напоминания",
  app: "Приложение",
  approvals: "Подтверждения решений",
  submissions: "Заявки",
  submission: "Заявка",
  audit: "Журнал действий",
  bonus_payout: "Список на премии",
  bonus_share: "Премия сотрудника",
  stats_report: "Отчёт статистики",
  service_price: "Стоимость услуги",
  document: "Акт сайта",
  person: "Карточка «Досье»",
  channel_binding: "Канал Discord",
  role_binding: "Роли Discord",
  system_log: "Системный журнал",
  warrant: "Ордер",
  legal_rehabilitation: "Заявка на реабилитацию",
  parole: "Заявка на УДО",
  server: "Окружение",
  app_settings: "Настройки приложения",
  approval: "Подтверждение решения",
  discord_interaction: "Действие в Discord",
  session: "Сессия",
  profile: "Профиль сотрудника",
  site: "Общий сайт",
  forms: "Формы",
  reports: "Отчёты статистики",
  dev: "Среда разработчика",
  public: "Публичные страницы",
  auth: "Вход в панель",
  recovery: "Восстановление Discord",
  logs: "Журнал",
  request: "Запрос",
  "parser-configs": "Парсер форума",
  "notification-settings": "Уведомления",
  "channel-bindings": "Каналы Discord",
  "role-bindings": "Роли Discord",
};


const FIELD_LABEL: Record<string, string> = {
  status: "Статус",
  title: "Название",
  name: "Название",
  color: "Цвет",
  role: "Роль",
  position: "Позиция",
  channelName: "Канал",
  parentName: "Категория",
  channelId: "ID канала",
  messageId: "ID сообщения",
  executorDiscordId: "Discord ID исполнителя",
  content: "Текст",
  amount: "Сумма",
  comment: "Комментарий",
  order: "Порядок",
  members: "Сотрудники",
  published: "Опубликовано",
  periodFrom: "Начало периода",
  periodTo: "Конец периода",
  showJudgeCases: "Показывать обращения судей",
  isOverdue: "Просрочено",
  updated: "Обновлено обращений",
  url: "Ссылка",
  hearingAt: "Время заседания",
  hearingPlace: "Место заседания",
  hearingIsOpen: "Открытое заседание",
  isOpen: "Открытое заседание",
  mutedUntil: "Отложено до",
  minutes: "Минут",
  kind: "Вид",
  fundAmount: "Фонд",
  carryOutAmount: "Перенесённый остаток",
  carryInAmount: "Остаток прошлых недель",
  shares: "Получателей",
  issued: "Выдано",
  deliveryStatus: "Доставка",
  watermark67: "Фон «67»",
  label: "Название",
  isEnabled: "Включено",
  mentions: "Упоминания",
  webhook: "Вебхук",
  honorable: "Достопочтенный",
  passport: "Паспорт указан",
  casesCount: "Обращений",
  organizationPercent: "Доля организации",
  embedTitles: "Заголовки вложений",
  target: "Объект Discord",
  restoredEdges: "Возвращено связей",
  skippedEdges: "Не возвращено связей",
  templateLost: "Шаблон утрачен",
  displayName: "Имя",
  forumUsername: "Ник на форуме",
  passportNumber: "Паспорт",
  documentType: "Тип документа",
  style: "Оформление",
  body: "Данные запроса",
  description: "Описание",
  savedAt: "Последнее сохранение",
  nodeIds: "Узлы схемы",
  relinkedNodes: "Возвращён на узлы схемы",
  fields: "Возвращённые поля",
};

const roleLabel = (role: string) => ROLE_LABEL[role] ?? "";

export const actionLabel = (action: string) =>
  ACTION_LABEL[action] ?? (/^(GET|POST|PUT|PATCH|DELETE) /.test(action) ? "Запрос панели" : "Действие в системе");
export const entityLabel = (entity: string) => ENTITY_LABEL[entity] ?? "Другое";
export const actorName = (actor: AuditItem["actor"] | { username: string; globalName: string | null } | null) =>
  actor ? (actor.globalName ?? actor.username) : "Система";
const originLabel = (item: AuditItem) =>
  item.action === "CHANNEL_MOVED" || item.action === "BOT_MESSAGE_DELETED"
    ? "Discord"
    : item.origin === "bot"
      ? "Бот"
      : item.origin === "site"
        ? "Сайт"
        : "Веб-панель";

export function categoryOf(item: Pick<AuditItem, "action" | "restore">): Category {
  const code = item.action;
  if (code === "MEMBER_RESTORED") return "update";
  if (item.restore?.revertOf || /_(RESTORED|UNDELETED)$/.test(code)) return "restore";
  const method = /^(GET|POST|PUT|PATCH|DELETE) /.exec(code)?.[1];
  if (method) return method === "POST" ? "create" : method === "DELETE" ? "delete" : "update";
  if (/_(DELETED|REVOKED|CLEARED|REMOVED)$/.test(code) || code.endsWith(".delete")) return "delete";
  if (code.endsWith("_UNPUBLISHED")) return "update";
  if (/_(CREATED|ADDED|GRANTED|BOUND|PUBLISHED|ASSIGNED)$/.test(code)) return "create";
  return "update";
}

export const CATEGORY_VIEW: Record<Category, { label: string; icon: string }> = {
  create: { label: "Создание", icon: "M12 5v14M5 12h14" },
  update: { label: "Изменение", icon: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" },
  delete: { label: "Удаление", icon: "M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" },
  restore: { label: "Восстановление", icon: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" },
};

export const FILTER_CATEGORIES: Category[] = ["create", "update", "delete"];

const SCOPE_LABEL: Record<string, string> = {
  "settings.manage": "настройка сервера",
  "staff.manage": "управление составом",
  "cases.manage": "управление обращениями",
  "docflow.manage": "управление документооборотом",
  "economy.manage": "управление экономикой",
  "access.manage": "управление доступом",
  "audit.restore": "восстановление из аудита",
};
const scopeLabel = (scope: string | null) => SCOPE_LABEL[scope ?? ""] ?? "управление этим разделом";

// Дата записи: «7 ноября 2026 в 22:51».
export function auditDate(value: string): string {
  const date = new Date(value);
  const day = date.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: MOSCOW_TZ }).replace(/\s*г\.?$/, "");
  const clock = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: MOSCOW_TZ });
  return `${day} в ${clock}`;
}

const shortDate = (value: string) =>
  new Date(value).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: MOSCOW_TZ });
export const fullDate = (value: string) =>
  new Date(value).toLocaleString("ru-RU", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: MOSCOW_TZ });

export function dayTitle(value: string): string {
  const day = moscowDayKey(value);
  if (day === moscowDayKey(Date.now())) return "Сегодня";
  if (day === moscowDayKey(Date.now() - 86_400_000)) return "Вчера";
  return new Date(value).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: MOSCOW_TZ });
}

export type Period = "" | "today" | "7d" | "30d" | "custom";

export function periodRange(period: Period, from: string, to: string): { from?: string; to?: string } {
  const start = (daysAgo: number) => moscowDayStart(moscowDayKey(Date.now() - daysAgo * 86_400_000));
  if (period === "today") return { from: start(0) };
  if (period === "7d") return { from: start(6) };
  if (period === "30d") return { from: start(29) };
  if (period === "custom") {
    return {
      ...(from ? { from: moscowDayStart(from) } : {}),
      ...(to ? { to: moscowDayEnd(to) } : {}),
    };
  }
  return {};
}

export const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

export default function Audit({ serverId }: { serverId: string }) {
  const me = useMe();
  const [params] = useSearchParams();
  const scopes = me.data?.servers.find((s) => s.id === serverId)?.scopes ?? [];
  const isDeveloper = Boolean(me.data?.user.isDeveloper);
  const canObjects = isDeveloper || scopes.includes("audit.restore");
  const view = params.get("view") === "objects" && canObjects ? "objects" : "events";
  usePageTitle(view === "objects" ? "Объекты Discord" : "Аудит");

  // «Объекты Discord» открываются из меню.
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={view === "objects" ? "Объекты Discord" : "Аудит"} />
      {view === "objects" ? <DiscordObjects serverId={serverId} /> : <Events serverId={serverId} scopes={scopes} isDeveloper={isDeveloper} />}
    </div>
  );
}

const EMPTY_FILTERS = {
  search: "",
  category: "" as "" | Category,
  action: "",
  actorId: "",
  entity: "",
  period: "" as Period,
  from: "",
  to: "",
  status: "" as "" | "restorable" | "restored",
  reversible: false,
  page: 1,
};

function Events({ serverId, scopes, isDeveloper }: { serverId: string; scopes: string[]; isDeveloper: boolean }) {
  const { notify } = useToast();
  const client = useQueryClient();
  const me = useMe();
  const invalidate = useInvalidate(serverId);
  const links: AuditLinks = { serverId, siteUrl: me.data?.access.siteUrl ?? null };
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [busy, setBusy] = useState<string | null>(null);

  const set = (patch: Partial<typeof filters>) => setFilters((prev) => ({ ...prev, ...patch, page: patch.page ?? 1 }));

  const query = useMemo(() => {
    const q = new URLSearchParams();
    const range = periodRange(filters.period, filters.from, filters.to);
    const entries: [string, string | undefined][] = [
      ["search", filters.search.trim() || undefined],
      ["category", filters.category || undefined],
      ["action", filters.action || undefined],
      ["actorId", filters.actorId || undefined],
      ["entity", filters.entity || undefined],
      ["from", range.from],
      ["to", range.to],
      ["status", filters.status || undefined],
      ["reversible", filters.reversible ? "true" : undefined],
      ["page", String(filters.page)],
    ];
    for (const [key, value] of entries) if (value) q.set(key, value);
    return q.toString();
  }, [filters]);

  const logs = useQuery({
    queryKey: ["audit", serverId, query],
    queryFn: () => api.get<AuditPage>(`/api/servers/${serverId}/audit?${query}`),
  });
  const actions = useQuery({ queryKey: ["audit-actions", serverId], queryFn: () => api.get<string[]>(`/api/servers/${serverId}/audit/actions`) });
  const entities = useQuery({ queryKey: ["audit-entities", serverId], queryFn: () => api.get<string[]>(`/api/servers/${serverId}/audit/entities`) });
  const actors = useQuery({
    queryKey: ["audit-actors", serverId],
    queryFn: () => api.get<{ id: string; username: string; globalName: string | null }[]>(`/api/servers/${serverId}/audit/actors`),
  });

  const canRestore = (item: AuditItem) =>
    Boolean(item.restore?.scope && (isDeveloper || (scopes.includes("audit.restore") && scopes.includes(item.restore.scope))));

  const restore = async (item: AuditItem) => {
    setBusy(item.id);
    try {
      const result = await api.post<{ ok: boolean; message: string; warning?: string }>(`/api/servers/${serverId}/audit/${item.id}/restore`);
      if (result.warning) notify(result.warning, "error");
      void client.invalidateQueries({ queryKey: ["audit", serverId] });
      void client.invalidateQueries({ queryKey: ["audit-event", serverId] });
      void client.invalidateQueries({ queryKey: ["audit-actions", serverId] });
      invalidate("docflow", "docflow-templates", "positions", "members", "removed-members", "recovery", "recovery-artifacts");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Восстановить не удалось", "error");
    } finally {
      setBusy(null);
    }
  };

  const filtered = JSON.stringify({ ...filters, page: 1 }) !== JSON.stringify(EMPTY_FILTERS);
  const pages = logs.data ? Math.max(1, Math.ceil(logs.data.total / logs.data.perPage)) : 1;

  return (
    <>
      <div className="audit-filters flex flex-col gap-1">
        <FilterBar>
          <input
            type="search"
            placeholder="Поиск по журналу…"
            aria-label="Поиск по описанию события"
            value={filters.search}
            onChange={(e) => set({ search: e.target.value })}
          />
          <select value={filters.category} onChange={(e) => set({ category: e.target.value as Category | "" })} aria-label="Тип действия">
            <option value="">Все типы</option>
            {FILTER_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_VIEW[c].label}
              </option>
            ))}
          </select>
          <select value={filters.action} onChange={(e) => set({ action: e.target.value })} aria-label="Действие">
            <option value="">Все действия</option>
            {[...(actions.data ?? [])]
              .sort((a, b) => actionLabel(a).localeCompare(actionLabel(b), "ru"))
              .map((action) => (
                <option key={action} value={action}>
                  {actionLabel(action)}
                </option>
              ))}
          </select>
          <select value={filters.actorId} onChange={(e) => set({ actorId: e.target.value })} aria-label="Пользователь">
            <option value="">Все пользователи</option>
            {(actors.data ?? []).map((actor) => (
              <option key={actor.id} value={actor.id}>
                {actorName(actor)}
              </option>
            ))}
          </select>
          <select value={filters.entity} onChange={(e) => set({ entity: e.target.value })} aria-label="Объект">
            <option value="">Все объекты</option>
            {[...(entities.data ?? [])]
              .sort((a, b) => entityLabel(a).localeCompare(entityLabel(b), "ru"))
              .map((entity) => (
                <option key={entity} value={entity}>
                  {entityLabel(entity)}
                </option>
              ))}
          </select>
          <select value={filters.period} onChange={(e) => set({ period: e.target.value as Period })} aria-label="Период">
            <option value="">За всё время</option>
            <option value="today">Сегодня</option>
            <option value="7d">Последние 7 дней</option>
            <option value="30d">Последние 30 дней</option>
            <option value="custom">Свой период…</option>
          </select>
          <select value={filters.status} onChange={(e) => set({ status: e.target.value as typeof filters.status })} aria-label="Статус">
            <option value="">Любой статус</option>
            <option value="restorable">Можно восстановить</option>
            <option value="restored">Восстановлено</option>
          </select>
        </FilterBar>
        <div className="flex flex-wrap items-center gap-y-2 gap-x-4 min-h-8 text-[.8125rem]">
          {filters.period === "custom" && (
            <span className="inline-flex flex-wrap items-center gap-2 text-muted [&>label]:inline-flex [&>label]:items-center [&>label]:gap-2">
              <label>
                с <DatePicker compact className="w-[9.5rem]" today={todayIso()} value={filters.from} max={filters.to || undefined} onChange={(from) => set({ from })} label="Начало периода" />
              </label>
              <label>
                по <DatePicker compact className="w-[9.5rem]" today={todayIso()} value={filters.to} min={filters.from || undefined} onChange={(to) => set({ to })} label="Конец периода" />
              </label>
            </span>
          )}
          <label className="inline-flex items-center gap-[.45rem] text-muted cursor-pointer hover:text-ink">
            <input type="checkbox" checked={filters.reversible} onChange={(e) => set({ reversible: e.target.checked })} />
            Только действия, которые можно отменить
          </label>
          {filtered && (
            <Button size="sm" variant="ghost" onClick={() => setFilters(EMPTY_FILTERS)}>
              Сбросить фильтры
            </Button>
          )}
          {logs.data && <span className="ml-auto caption">Найдено событий: {logs.data.total}</span>}
        </div>
      </div>

      {logs.isLoading && <LoadingState label="Загружаем журнал" />}
      {logs.isError && <ErrorState error={logs.error} onRetry={() => void logs.refetch()} />}
      {logs.data && logs.data.items.length === 0 && (
        <EmptyState title={filtered ? "По этим условиям событий нет" : "Событий пока нет"} />
      )}

      {logs.data && logs.data.items.length > 0 && (
        <ol className={feed.list}>
          {logs.data.items.map((item) => (
            <li key={item.id}>
              <EventCard item={item} links={links} canRestore={canRestore(item)} busy={busy === item.id} onRestore={() => void restore(item)} />
            </li>
          ))}
        </ol>
      )}

      {logs.data && logs.data.total > logs.data.perPage && (
        <div className={feed.pager}>
          <Button disabled={filters.page <= 1} onClick={() => setFilters((p) => ({ ...p, page: p.page - 1 }))}>
            Назад
          </Button>
          <span className="pager-info">
            Страница {filters.page} из {pages}
          </span>
          <Button disabled={filters.page >= pages} onClick={() => setFilters((p) => ({ ...p, page: p.page + 1 }))}>
            Дальше
          </Button>
        </div>
      )}
    </>
  );
}

function RestoreLine({ item, canRestore, busy, onRestore }: { item: AuditItem; canRestore: boolean; busy: boolean; onRestore: () => void }) {
  const info = item.restore;
  if (!info) return null;
  if (info.restored) {
    const { actor, at } = info.restored;
    return (
      <span className="restore-done" title={at ? `Восстановлено ${fullDate(at)}` : undefined}>
        <Icon d={CATEGORY_VIEW.restore.icon} size={12} />
        Восстановлено
        {actor && (
          <span className="restore-done-actor">
            <UserChip user={actor} />
          </span>
        )}
      </span>
    );
  }
  if (info.available && canRestore) {
    return (
      <button type="button" className="btn btn-compact btn-secondary disabled:cursor-default disabled:opacity-60" disabled={busy} onClick={onRestore}>
        <Icon d={CATEGORY_VIEW.restore.icon} size={12} />
        {busy ? "Восстанавливаем…" : "Восстановить"}
      </button>
    );
  }
  if (info.scope === "developer" && !canRestore) return null;
  if (info.available) {
    return <span className="restore-note">Восстановить может пользователь с правом «{scopeLabel(info.scope)}»</span>;
  }
  if (info.reason && info.scope) return <span className="restore-note">Восстановить нельзя: {info.reason.charAt(0).toLowerCase() + info.reason.slice(1)}</span>;
  return null;
}

function EventText({ item, links }: { item: AuditItem; links?: AuditLinks }) {
  const parts = auditSentence(item, links ?? { serverId: null, siteUrl: null });
  if (parts.length === 1 && parts[0] === "") return <>{actionLabel(item.action)}</>;
  return (
    <>
      {parts.map((part, index) => {
        if (typeof part === "string") return <Fragment key={index}>{part}</Fragment>;
        if (part.kind === "user") return <UserChip key={index} user={part.user} />;
        return (
          <a key={index} className="audit-object" href={part.href} target="_blank" rel="noreferrer">
            {part.label}
          </a>
        );
      })}
    </>
  );
}

// Карточка события журнала.
export function EventCard({
  item,
  links,
  canRestore,
  busy,
  onOpen,
  onRestore,
  extraMeta,
}: {
  item: AuditItem;
  links?: AuditLinks;
  canRestore: boolean;
  busy: boolean;
  onOpen?: (id: string) => void;
  onRestore: () => void;
  extraMeta?: ReactNode;
}) {
  const kind = categoryOf(item);
  const restored = Boolean(item.restore?.restored);
  const failed = failedStatus(item);
  return (
    <article className={`${feed.row} ${feed.audit} ${restored ? feed.accentRestored : feed.accent[kind]}`} title={actionLabel(item.action)}>
      <div className={feed.top}>
        <UserChip user={item.actor} />
        {extraMeta && <span className={feed.sub}>{extraMeta}</span>}
      </div>
      <time className={feed.time} dateTime={item.createdAt} title={fullDate(item.createdAt)}>
        {auditDate(item.createdAt)}
      </time>
      <p className={feed.summary}>
        <EventText item={item} links={links} />
        {item.editedAt && <span className="ml-2 text-[.75rem] text-warn whitespace-nowrap">исправлено</span>}
        {failed && <span className="ml-2 text-[.75rem] text-danger whitespace-nowrap">отказ {failed}</span>}
      </p>
      <div className={feed.side}>
        <RestoreLine item={item} canRestore={canRestore} busy={busy} onRestore={onRestore} />
        {onOpen && (
          <button type="button" className="link-muted whitespace-nowrap text-[.8125rem] hover:underline" onClick={() => onOpen(item.id)}>
            Подробнее
          </button>
        )}
      </div>
    </article>
  );
}

function failedStatus(item: AuditItem): number | null {
  const status = item.after && typeof item.after === "object" ? (item.after as { status?: unknown }).status : undefined;
  return typeof status === "number" && status >= 400 && /^(GET|POST|PUT|PATCH|DELETE) /.test(item.action) ? status : null;
}

type Flat = Map<string, unknown>;

function flatten(value: unknown, prefix = "", out: Flat = new Map(), depth = 0): Flat {
  if (value && typeof value === "object" && !Array.isArray(value) && depth < 4) {
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (!prefix && (key === "revertOf" || key === "snapshot")) continue;
      flatten(inner, prefix ? `${prefix}.${key}` : key, out, depth + 1);
    }
    return out;
  }
  if (Array.isArray(value) && value.some((v) => v && typeof v === "object") && depth < 4) {
    value.forEach((inner, index) => flatten(inner, `${prefix}[${index}]`, out, depth + 1));
    if (!value.length) out.set(prefix, []);
    return out;
  }
  out.set(prefix, value);
  return out;
}

const plain = (value: unknown): string => {
  if (value === undefined) return "";
  if (value === null) return "null";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
};

const pathLabel = (path: string) => {
  const last = path.split(".").pop()!.replace(/\[\d+\]$/, "");
  const head = path.includes(".") ? path.slice(0, path.lastIndexOf(".") + 1) : "";
  return FIELD_LABEL[last] ? `${head}${FIELD_LABEL[last]}` : path;
};

function Diffed({ was, now, side }: { was: string; now: string; side: "was" | "now" }) {
  let head = 0;
  while (head < was.length && head < now.length && was[head] === now[head]) head++;
  let tail = 0;
  while (tail < was.length - head && tail < now.length - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const text = side === "was" ? was : now;
  const middle = text.slice(head, text.length - tail);
  const context = 60;
  const before = text.slice(0, head);
  const after = text.slice(text.length - tail);
  return (
    <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">
      {before.length > context ? `…${before.slice(-context)}` : before}
      {middle && <mark className={`rounded-[3px] py-0 px-[.1rem] text-ink ${side === "was" ? "bg-[color-mix(in_srgb,var(--color-danger)_28%,transparent)] line-through decoration-[color-mix(in_srgb,var(--color-danger)_70%,transparent)]" : "bg-[color-mix(in_srgb,var(--color-ok)_28%,transparent)]"}`}>{middle}</mark>}
      {after.length > context ? `${after.slice(0, context)}…` : after}
    </span>
  );
}

type DiffRow = { path: string; was: unknown; now: unknown; kind: "changed" | "added" | "removed" | "same" };

const KIND_LABEL: Record<DiffRow["kind"], string> = { changed: "изменено", added: "добавлено", removed: "удалено", same: "без изменений" };
const KIND_TONE: Record<DiffRow["kind"], string> = { changed: "text-info", added: "text-ok", removed: "text-danger", same: "text-faint" };
const ROW_TONE: Record<DiffRow["kind"], string> = {
  changed: "[&>td:last-child]:text-ink [&>td:last-child]:bg-[color-mix(in_srgb,var(--color-info)_8%,transparent)]",
  added: "",
  removed: "",
  same: "[&>td]:text-muted",
};

// Изменения было/стало.
function Changes({ before, after }: { before?: Record<string, unknown> | null; after?: Record<string, unknown> | null }) {
  const [showSame, setShowSame] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const b = flatten(before ?? {});
  const a = flatten(after ?? {});
  const hasBefore = b.size > 0;
  const hasAfter = a.size > 0;
  const rows: DiffRow[] = [...new Set([...b.keys(), ...a.keys()])].map((path) => {
    const was = b.get(path);
    const now = a.get(path);
    const kind: DiffRow["kind"] = !b.has(path) ? "added" : !a.has(path) ? "removed" : plain(was) === plain(now) ? "same" : "changed";
    return { path, was, now, kind };
  });
  if (!rows.length) return null;
  const comparing = hasBefore && hasAfter;
  const counts = { changed: 0, added: 0, removed: 0, same: 0 };
  for (const row of rows) counts[row.kind] += 1;
  const shown = comparing && !showSame ? rows.filter((r) => r.kind !== "same") : rows;

  return (
    <DetailSection title={comparing ? "Изменения" : hasBefore ? "Было" : "Данные действия"}>
      {comparing && (
        <div className="flex flex-wrap items-center gap-y-[.3rem] gap-x-4 mb-2 caption">
          <span>Изменено: {counts.changed}</span>
          {counts.added > 0 && <span>добавлено: {counts.added}</span>}
          {counts.removed > 0 && <span>удалено: {counts.removed}</span>}
          {counts.same > 0 && (
            <button type="button" className="link-muted text-[.8125rem] underline" onClick={() => setShowSame((v) => !v)}>
              {showSame ? "Скрыть неизменённые" : `Показать неизменённые (${counts.same})`}
            </button>
          )}
        </div>
      )}
      <div className="overflow-x-auto border border-rule rounded-md">
        <table className="w-full border-collapse text-[.8125rem] [&_th]:text-left [&_th]:font-medium [&_th]:text-muted [&_th]:bg-inset [&_th]:py-[.45rem] [&_th]:px-[.7rem] [&_th]:border-b [&_th]:border-b-rule [&_th]:align-top [&_th]:[overflow-wrap:anywhere] [&_td]:py-[.45rem] [&_td]:px-[.7rem] [&_td]:border-b [&_td]:border-b-rule [&_td]:align-top [&_td]:[overflow-wrap:anywhere] [&_tr:last-child_td]:border-b-0 [&_td:first-child]:w-[28%] [&_td:first-child]:text-muted">
          <thead>
            <tr>
              <th>Поле</th>
              {comparing ? (
                <>
                  <th>Было</th>
                  <th>Стало</th>
                </>
              ) : (
                <th>Значение</th>
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const was = plain(row.was);
              const now = plain(row.now);
              const long = was.length > 140 || now.length > 140;
              const expanded = open === row.path;
              return (
                <tr key={row.path} className={ROW_TONE[row.kind]}>
                  <td>
                    <div className="text-ink">{pathLabel(row.path)}</div>
                    {comparing && <div className={`mt-[.15rem] text-[.6875rem] ${KIND_TONE[row.kind]}`}>{KIND_LABEL[row.kind]}</div>}
                  </td>
                  {comparing ? (
                    <>
                      <td>
                        {row.kind === "added" ? <span className="text-faint">—</span> : row.kind === "changed" && !expanded ? <Diffed was={was} now={now} side="was" /> : <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{expanded ? was : was.slice(0, 400)}</span>}
                      </td>
                      <td>
                        {row.kind === "removed" ? <span className="text-faint">—</span> : row.kind === "changed" && !expanded ? <Diffed was={was} now={now} side="now" /> : <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{expanded ? now : now.slice(0, 400)}</span>}
                        {long && (
                          <button type="button" className="link-muted mt-1 block text-[.8125rem] underline" onClick={() => setOpen(expanded ? null : row.path)}>
                            {expanded ? "Свернуть" : "Показать значения целиком"}
                          </button>
                        )}
                      </td>
                    </>
                  ) : (
                    <td>
                      <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{expanded || !long ? (hasBefore ? was : now) : `${(hasBefore ? was : now).slice(0, 400)}…`}</span>
                      {long && (
                        <button type="button" className="link-muted mt-1 block text-[.8125rem] underline" onClick={() => setOpen(expanded ? null : row.path)}>
                          {expanded ? "Свернуть" : "Показать целиком"}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </DetailSection>
  );
}

const SNAPSHOT_LABEL: Record<string, string> = {
  bonus_payouts: "Список на премии",
  bonus_shares: "Доли получателей",
  financial_operations: "Начисления в экономике",
  stats_reports: "Отчёт статистики",
  permissions: "Доступ к панели",
  site_documents: "Акт сайта",
  site_persons: "Карточка «Досье»",
  site_templates: "Шаблон сайта",
  site_warrants: "Ордер сайта",
  site_evidence: "Доказательство",
  site_parties: "Участник дела",
};

function SnapshotView({ value }: { value: unknown }) {
  const snapshot = (value as { snapshot?: { table: string; rows: Record<string, unknown>[] }[] } | null)?.snapshot;
  if (!Array.isArray(snapshot) || !snapshot.length) return null;
  return (
    <DetailSection title="Сохранённая копия для восстановления">
      <div className="space-y-2">
        {snapshot.map((group) => (
          <details key={group.table} className="[&_summary]:cursor-pointer [&_summary]:text-[.8125rem] [&_summary]:text-muted [&_summary:hover]:text-ink [&_pre]:mt-1 [&_pre]:max-h-72 [&_pre]:overflow-auto [&_pre]:py-[.6rem] [&_pre]:px-[.7rem] [&_pre]:rounded-md [&_pre]:text-[.75rem] [&_pre]:leading-normal [&_pre]:text-ink [&_pre]:bg-inset [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere]">
            <summary>
              {SNAPSHOT_LABEL[group.table] ?? group.table} — строк: {group.rows.length} <span className="text-faint">({group.table})</span>
            </summary>
            {group.rows.map((row, index) => (
              <pre key={index}>{JSON.stringify(row, null, 2)}</pre>
            ))}
          </details>
        ))}
      </div>
    </DetailSection>
  );
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-rule pt-4">
      <h3 className="mb-2 font-medium text-ink">{title}</h3>
      {children}
    </section>
  );
}

export function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="meta-label">{label}</div>
      <div className="meta-value">{value}</div>
    </div>
  );
}

export function EventDetails({
  serverId,
  id,
  onOpen,
  onClose,
  canRestore,
  busy,
  onRestore,
  preset,
  extra,
  onDelete,
  canDelete,
}: {
  serverId: string | null;
  id: string | null;
  onOpen: (id: string) => void;
  onClose: () => void;
  canRestore: (item: AuditItem) => boolean;
  busy: string | null;
  onRestore: (item: AuditItem) => void;
  preset?: AuditItem | null;
  extra?: (item: AuditItem) => ReactNode;
  onDelete?: (item: AuditItem) => void;
  canDelete?: (item: AuditItem) => boolean;
}) {
  const usePreset = Boolean(preset && preset.id === id);
  const event = useQuery({
    queryKey: ["audit-event", serverId, id],
    queryFn: () => api.get<AuditItem>(`/api/servers/${serverId}/audit/${id}`),
    enabled: Boolean(id && serverId && !usePreset),
  });
  const item = usePreset ? preset! : (event.data ?? null);
  const related = useQuery({
    queryKey: ["audit", serverId, "entity", item?.entityId],
    queryFn: () => api.get<AuditPage>(`/api/servers/${serverId}/audit?perPage=12&entityId=${encodeURIComponent(item!.entityId!)}`),
    enabled: Boolean(item?.entityId && serverId),
  });
  const kind = item ? categoryOf(item) : "update";
  const snapshot = item?.before && typeof item.before === "object" ? (item.before as { node?: { title?: string; kind?: string }; edges?: unknown[] }) : null;

  return (
    <>
      <Modal
        open={id !== null}
        size="lg"
        title={item ? actionLabel(item.action) : "Событие"}
        description={item?.summary ?? undefined}
        onClose={onClose}
        footer={
          <>
            {item && onDelete && (canDelete?.(item) ?? true) && (
              <Button variant="danger" disabled={busy === item.id} onClick={() => onDelete(item)}>
                Удалить запись
              </Button>
            )}
            <span className="flex-1" />
            {item?.restore?.available && !item.restore.restored && canRestore(item) && (
              <Button variant="primary" disabled={busy === item.id} onClick={() => onRestore(item)}>
                {busy === item.id ? "Восстанавливаем…" : "Восстановить"}
              </Button>
            )}
            <Button onClick={onClose}>Закрыть</Button>
          </>
        }
      >
        {!usePreset && event.isLoading && <LoadingState />}
        {!usePreset && event.isError && <ErrorState error={event.error} onRetry={() => void event.refetch()} />}
        {item && (
          <div className="space-y-4">
            <div className={`flex flex-wrap items-center gap-[.6rem] ${feed.accent[kind]}`}>
              <span className="grid place-items-center w-7 h-7 rounded-md flex-none text-[color:var(--audit-accent)] bg-inset" aria-hidden>
                <Icon d={CATEGORY_VIEW[kind].icon} />
              </span>
              <span className="font-semibold text-ink">{CATEGORY_VIEW[kind].label}</span>
              {item.editedAt && <Tag tone="warn">описание исправлено {shortDate(item.editedAt)}</Tag>}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Detail label="Пользователь" value={<UserChip user={item.actor} />} />
              <Detail label="Роль" value={item.actorRole ? roleLabel(item.actorRole) : "—"} />
              <Detail label="Discord ID" value={item.actor?.discordUserId ?? String(item.after?.executorDiscordId ?? "—")} />
              <Detail label="Дата и время" value={fullDate(item.createdAt)} />
              <Detail label="Действие" value={<>{actionLabel(item.action)} <span className="text-muted">({item.action})</span></>} />
              <Detail label="Откуда" value={originLabel(item)} />
              <Detail label="Объект" value={entityLabel(item.entity)} />
              <Detail label="ID объекта" value={item.entityId ? <code className="text-[.8125rem] py-[.05rem] px-[.3rem] rounded-sm bg-inset [overflow-wrap:anywhere]">{item.entityId}</code> : "—"} />
              {extra?.(item)}
            </div>

            <DetailSection title="Восстановление">
              <RestoreDetails item={item} canRestore={canRestore(item)} />
            </DetailSection>

            {item.action === "CHANNEL_MOVED" && (
              <DetailSection title="Перемещение канала">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-md bg-inset p-3 text-sm">
                    <div className="mb-1 text-xs text-muted">Было</div>
                    <div>Канал: <strong>{String(item.before?.channelName ?? "—")}</strong></div>
                    <div>Категория: {String(item.before?.parentName ?? "Без категории")}</div>
                    <div>Позиция: {String(item.before?.position ?? "—")}</div>
                  </div>
                  <div className="rounded-md bg-inset p-3 text-sm">
                    <div className="mb-1 text-xs text-muted">Стало</div>
                    <div>Канал: <strong>{String(item.after?.channelName ?? item.before?.channelName ?? "—")}</strong></div>
                    <div>Категория: {String(item.after?.parentName ?? "Без категории")}</div>
                    <div>Позиция: {String(item.after?.position ?? "—")}</div>
                  </div>
                </div>
                <p className="mt-2 text-xs text-muted">
                  Запись Discord Audit Log: {String(item.after?.auditLogId ?? "—")}. Это действие записывается только в веб-журнале и не отправляется в Discord.
                </p>
              </DetailSection>
            )}

            {snapshot?.node && (
              <DetailSection title="Что было удалено">
                <div className="rounded-md bg-inset p-3 text-sm">
                  <div>
                    {snapshot.node.kind === "DOCUMENT" ? "Документ" : "Заметка"}: <strong>{snapshot.node.title}</strong>
                  </div>
                  <div className="text-muted">Связей вместе с ним: {snapshot.edges?.length ?? 0}</div>
                </div>
              </DetailSection>
            )}

            {item.action !== "CHANNEL_MOVED" && <Changes before={item.before} after={item.after} />}
            <SnapshotView value={item.before} />

            {item.entityId && (
              <DetailSection title="История объекта">
                {related.isLoading ? (
                  <p className="text-muted">Загружаем…</p>
                ) : (related.data?.items ?? []).length <= 1 ? (
                  <p className="text-muted">Других событий с этим объектом нет.</p>
                ) : (
                  <ol className="flex flex-col [&_button]:flex [&_button]:items-center [&_button]:gap-[.6rem] [&_button]:w-full [&_button]:py-[.4rem] [&_button]:px-2 [&_button]:rounded-sm [&_button]:text-left [&_button]:text-[.8125rem] [&_button]:text-ink [&_button:hover:not(:disabled)]:bg-inset">
                    {(related.data?.items ?? []).map((other) => (
                      <li key={other.id} className={feed.accent[categoryOf(other)]}>
                        <button type="button" className={other.id === item.id ? "bg-inset cursor-default" : ""} disabled={other.id === item.id} onClick={() => onOpen(other.id)}>
                          <span className="w-2 h-2 rounded-[999px] flex-none bg-[var(--audit-accent)]" aria-hidden />
                          <span className="min-w-0 flex-1 truncate">{other.summary || actionLabel(other.action)}</span>
                          <span className="shrink-0 text-muted">{shortDate(other.createdAt)}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </DetailSection>
            )}

            {(item.before || item.after) && (
              <details className="[&_summary]:cursor-pointer [&_summary]:text-[.8125rem] [&_summary]:text-muted [&_summary:hover]:text-ink [&_pre]:mt-1 [&_pre]:max-h-72 [&_pre]:overflow-auto [&_pre]:py-[.6rem] [&_pre]:px-[.7rem] [&_pre]:rounded-md [&_pre]:text-[.75rem] [&_pre]:leading-normal [&_pre]:text-ink [&_pre]:bg-inset [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere]">
                <summary>Исходные данные записи</summary>
                {item.before && (
                  <>
                    <div className="mt-2 text-xs text-muted">До</div>
                    <pre>{JSON.stringify(item.before, null, 2)}</pre>
                  </>
                )}
                {item.after && (
                  <>
                    <div className="mt-2 text-xs text-muted">После</div>
                    <pre>{JSON.stringify(item.after, null, 2)}</pre>
                  </>
                )}
              </details>
            )}
          </div>
        )}
      </Modal>

    </>
  );
}

function RestoreDetails({ item, canRestore }: { item: AuditItem; canRestore: boolean }) {
  const info = item.restore;
  if (!info?.scope) return <p className="text-muted">Это действие не отменяется из журнала.</p>;
  if (info.restored) {
    return (
      <p className="text-ink">
        Восстановлено
        {info.restored.actor && <> · {actorName(info.restored.actor)}</>}
        {info.restored.at && <> · {fullDate(info.restored.at)}</>}
        {!info.restored.at && <span className="text-muted"> — сообщение уже возвращено в Discord</span>}
      </p>
    );
  }
  if (info.available) {
    return (
      <p className="text-ink">
        Можно восстановить.{" "}
        {!canRestore && <span className="text-muted">{info.scope === "developer" ? "Это может сделать только разработчик." : `Нужно право «${scopeLabel(info.scope)}».`}</span>}
      </p>
    );
  }
  return <p className="text-muted">Восстановить нельзя: {info.reason ?? "—"}</p>;
}
