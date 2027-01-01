import type { DeputyPermission } from "@court/core/deputy-permissions";

export type { DeputyPermission };
export type AccessRole = "DEVELOPER" | "LEADER" | "DEPUTY_LEADER";

export interface SessionUser {
  userId: string;
  discordUserId: string;
  username: string;
  isDeveloper: boolean;
}

export interface ServerSummary {
  id: string;
  name: string;
  label: string;
  iconUrl: string | null;
  discordGuildId: string;
  role: AccessRole;
  scopes: string[];
  permissions: DeputyPermission[];
  grantablePermissions: DeputyPermission[];
}

export interface Me {
  user: SessionUser;
  servers: ServerSummary[];
  access: { panel: boolean; site: boolean; siteUrl: string | null };
}

export type StatKind = "NEUTRAL" | "ACCEPTED" | "RETURNED" | "RESOLVED" | "REJECTED";

export const STAT_KIND_LABELS: Record<StatKind, string> = {
  NEUTRAL: "В работе",
  ACCEPTED: "Принято",
  RETURNED: "Без движения",
  RESOLVED: "Рассмотрено",
  REJECTED: "Отклонено",
};

export type StatusStage = "NEW" | "IN_PROGRESS" | "DONE";

export const STATUS_STAGES: { value: StatusStage; label: string }[] = [
  { value: "NEW", label: "Новые" },
  { value: "IN_PROGRESS", label: "В работе" },
  { value: "DONE", label: "Завершённые" },
];

export interface StatusItem {
  id: string;
  name: string;
  color: string;
  stage: StatusStage;
  sortOrder: number;
  isDefault: boolean;
  isTerminal: boolean;
  isArchived: boolean;
  requiresApproval: boolean;
  statKind: StatKind;
}

export interface StaffMember {
  isLocalOnly?: boolean;
  memberId: string;
  discordUserId: string;
  username: string;
  displayName: string | null;
  forumUsername: string | null;
  passportNumber?: string | null;
  joinedAt?: string | null;
  avatarUrl?: string | null;
  honorable?: boolean;
  hasSignature?: boolean;
  signatureUrl?: string | null;
}

export interface PositionItem {
  id: string;
  name: string;
  sortOrder: number;
  members: StaffMember[];
}

export interface MemberItem extends StaffMember {
  positions: { id: string; name: string }[];
}

export type AssignmentRole = "PRESIDING" | "PANEL_JUDGE" | "SECRETARY";

export const ROLE_LABELS: Record<AssignmentRole, string> = {
  PRESIDING: "Председательствующий судья",
  PANEL_JUDGE: "Судья коллегии",
  SECRETARY: "Секретарь",
};

export const roleLabel = (role: string): string => ROLE_LABELS[role as AssignmentRole] ?? "Участник";

export interface CaseAssignee {
  memberId: string;
  role: AssignmentRole;
  discordUserId: string;
  displayName: string | null;
}

export interface CaseListItem {
  id: string;
  title: string;
  url: string;
  status: { id: string; name: string; color: string; stage?: StatusStage } | null;
  isOverdue: boolean;
  lastActivityAt: string | null;
  hearingAt: string | null;
  hearingPlace: string | null;
  assignees: CaseAssignee[];
}

export interface CaseListResponse {
  total: number;
  page: number;
  perPage: number;
  items: CaseListItem[];
}

export interface CaseDetail {
  id: string;
  title: string;
  url: string;
  status: { id: string; name: string; color: string; stage?: StatusStage } | null;
  authorExternalName: string | null;
  section: string | null;
  discoveredAt: string;
  lastActivityAt: string | null;
  statusChangedAt: string | null;
  isOverdue: boolean;
  assignees: CaseAssignee[];
  remindersMutedUntil: string | null;
  remindersMutedAt: string | null;
  remindersMuteMinutes: number | null;
  remindersMutedBy: string | null;
  hearingAt: string | null;
  hearingPlace: string | null;
  hearingIsOpen: boolean;
  presidingMemberId: string | null;
  panelMemberIds: string[];
  secretaryMemberIds: string[];
  parties: {
    plaintiffs: CaseParty[];
    prosecutor: CaseParty | null;
    defendants: CaseParty[];
  };
}

export interface CaseParty {
  displayName: string;
  discordUserId: string | null;
}

export const HEARING_PLACES = [
  { value: "ls_city_hall", label: "Капитолий города Лос-Сантос" },
  { value: "blaine_county_hall", label: "Капитолий округа Блэйн" },
] as const;

export interface ApprovalItem {
  id: string;
  createdAt: string;
  case: { id: string; title: string; url: string };
  status: { id: string; name: string; color: string; stage?: StatusStage };
  requestedBy: string;
}

export interface StatsTotals {
  received: number;
  accepted: number;
  resolved: number;
  rejected: number;
  open: number;
}

export interface JudgeStats {
  memberId: string;
  discordUserId: string;
  displayName: string;
  assigned: number;
  resolved: number;
  rejected: number;
  decidedCases: JudgeCase[];
  openCases: JudgeCase[];
}

export interface JudgeCase {
  id: string;
  title: string;
  url: string;
  status: string;
  statusColor: string;
  statusStage?: StatusStage | null;
  decidedAt: string | null;
}

export interface StatsSnapshot {
  period: { from: string; to: string };
  totals: StatsTotals;
  judges: JudgeStats[];
  byStatus: { name: string; color: string; stage?: StatusStage; count: number }[];
}

export interface PublishedReport extends StatsSnapshot {
  title: string;
  publishedAt: string;
  showJudgeCases?: boolean;
  cases: {
    title: string;
    url: string;
    status: string;
    judges: string[];
  }[];
}

export interface ReportItem {
  id: string;
  slug: string;
  title: string;
  publishedAt: string;
  periodFrom: string;
  periodTo: string;
  unpublishedAt?: string | null;
  showJudgeCases?: boolean;
}

export interface RoleBindingItem {
  key: string;
  roleIds: string[];
}

export type ChannelKind = "TEXT" | "FORUM";

export interface DirectoryChannel {
  id: string;
  name: string;
  category: string | null;
  isForum?: boolean;
}

export interface DirectoryRole {
  id: string;
  name: string;
  color: string;
}

export interface DiscordDirectory {
  channels: DirectoryChannel[];
  categories: { id: string; name: string }[];
  roles: DirectoryRole[];
}

export const ROLE_BINDINGS = [
  {
    key: "chairman",
    label: "Председатель (ПВС)",
  },
  {
    key: "deputy_chairman",
    label: "Заместитель председателя (ЗПВС)",
  },
  {
    key: "decisions",
    label: "Роль администратора для переноса темы",
  },
  {
    key: "hearing_guards",
    label: "Охрана зала заседаний",
  },
] as const;

export interface ParserRunItem {
  id: string;
  status: string;
  startedAt: string;
  durationMs: number | null;
  topicsFound: number;
  topicsNew: number;
  messagesNew: number;
}

export interface ParserConfigItem {
  id: string;
  name: string;
  displayName: string | null;
  sectionUrl: string;
  intervalSeconds: number;
  isEnabled: boolean;
  addToCases: boolean;
  instance: string | null;
  notifyEnabled: boolean;
  notifyChannelId: string | null;
  notifyWebhookUrl: string | null;
  notifyText: string | null;
  forumChannelId: string | null;
  forumWebhookUrl: string | null;
  forumText: string | null;
  forumMentions?: string[];
  notifyMentions?: string[];
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  runs?: ParserRunItem[];
}

export const NOTIFICATION_EVENT_LABELS: Record<string, string> = {
  CASE_CREATED: "Новое обращение",
  CASE_MESSAGE: "Новое сообщение по обращению",
  JUDGE_ASSIGNED: "Назначение судьи на обращение",
  SECRETARY_ASSIGNED: "Назначение секретаря",
  COLLEGIAL_JUDGE_ASSIGNED: "Добавление судьи в коллегию",
  HEARING_SCHEDULED: "Назначение судебного заседания",
  CASE_STALE: "Нет движения по обращению",
  DEADLINE_SOON: "Истекает срок ответа",
  DEADLINE_OVERDUE: "Просрочен срок ответа",
  PARSER_ERROR: "Сбой парсера",
  PARSER_RECOVERED: "Парсер восстановлен",
  BOT_PERMISSION_ERROR: "Боту не хватает прав",
};

export const notificationEventLabel = (type: string): string =>
  NOTIFICATION_EVENT_LABELS[type] ?? "Уведомление";

// Уведомления в ветку обращения.
export const THREAD_BOUND_EVENTS: ReadonlySet<string> = new Set([
  "CASE_MESSAGE",
  "SECRETARY_ASSIGNED",
  "CASE_STALE",
  "COLLEGIAL_JUDGE_ASSIGNED",
  "DEADLINE_SOON",
  "DEADLINE_OVERDUE",
]);
