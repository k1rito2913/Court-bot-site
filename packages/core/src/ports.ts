import type { ForumPost, ForumThreadSummary } from "@court/parser";

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export interface CaseRecord {
  id: string;
  serverId: string;
  externalId: string;
  url: string;
  title: string;
  statusId: string | null;
  lastSeenMessageExternalId: string | null;
  lastActivityAt: Date | null;
  processingState: "DISCOVERED" | "PROCESSED" | "UPDATED" | "ARCHIVED";
}

export interface CreateCaseInput {
  serverId: string;
  parserConfigId: string;
  externalId: string;
  url: string;
  title: string;
  authorExternalName: string | null;
  sourceCreatedAt: Date | null;
  lastActivityAt: Date | null;
  repliesCount: number;
  statusId: string | null;
  listedAsCase?: boolean;
}

export interface UpsertResult<T> {
  record: T;
  created: boolean;
}

export interface CaseRepository {
  createIfAbsent(input: CreateCaseInput): Promise<UpsertResult<CaseRecord>>;
  findByExternalId(serverId: string, externalId: string): Promise<CaseRecord | null>;
  updateActivity(
    caseId: string,
    patch: {
      lastActivityAt?: Date | null;
      lastJudgeReplyAt?: Date | null;
      lastPartyMessageAt?: Date | null;
      lastSeenMessageExternalId?: string | null;
      repliesCount?: number;
      processingState?: CaseRecord["processingState"];
      statusId?: string | null;
      listedAsCase?: boolean;
    },
  ): Promise<void>;
  listActiveAssignees(caseId: string): Promise<AssigneeRecord[]>;
}

export interface AssigneeRecord {
  memberId: string;
  role: AssignmentRole;
  displayName: string | null;
  forumUsername: string | null;
}

export interface MessageRecord {
  id: string;
  caseId: string;
  externalId: string;
  documentTypeKey: string | null;
  authorMemberId: string | null;
  postedAt: Date;
}

export interface CreateMessageInput {
  caseId: string;
  externalId: string;
  url: string | null;
  authorExternalId: string | null;
  authorExternalName: string;
  authorMemberId: string | null;
  documentTypeId: string | null;
  documentTypeKey: string | null;
  content: string;
  hasAttachment: boolean;
  attachments: { name: string; url: string | null }[];
  postedAt: Date;
  pageNumber: number | null;
}

export interface MessageRepository {
  createIfAbsent(input: CreateMessageInput): Promise<UpsertResult<MessageRecord>>;
}

export interface CreateEventInput {
  serverId: string;
  caseId: string;
  type: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  actorUserId?: string | null;
  sourceMessageId?: string | null;
}

export interface EventRecord {
  id: string;
  type: string;
  idempotencyKey: string;
}

export interface EventRepository {
  createIfAbsent(input: CreateEventInput): Promise<UpsertResult<EventRecord>>;
}

export interface DeadlineRecord {
  id: string;
  caseId: string;
  responsibleMemberId: string | null;
  expectedAction: string;
  startedAt: Date;
  dueAt: Date;
  state: "PENDING" | "COMPLETED" | "OVERDUE" | "CANCELLED";
  escalationLevel: number;
}

export interface CreateDeadlineInput {
  serverId: string;
  caseId: string;
  triggerEventId: string;
  responsibleMemberId: string | null;
  expectedAction: string;
  startedAt: Date;
  dueAt: Date;
}

export interface DeadlineRepository {
  createIfAbsent(input: CreateDeadlineInput): Promise<UpsertResult<DeadlineRecord>>;
  listOpenByCase(caseId: string): Promise<DeadlineRecord[]>;
  complete(deadlineId: string, completedAt: Date, byMessageId: string | null): Promise<void>;
  cancel(deadlineId: string, reason: string): Promise<void>;
  listDueForEscalation(query: DeadlineSweepQuery): Promise<DeadlineRecord[]>;
  markEscalated(deadlineId: string, level: number, at: Date): Promise<void>;
}

export interface DeadlineSweepQuery {
  now: Date;
  warnBefore: Date;
  escalateBefore: Date;
  limit: number;
  serverId?: string;
}

export interface EnqueueNotificationInput {
  serverId: string;
  eventType: string;
  dedupeKey: string;
  payload: Record<string, unknown>;
}

export interface NotificationOutbox {
  enqueue(input: EnqueueNotificationInput): Promise<{ enqueued: boolean }>;
}

export interface LockService {
  acquire(key: string, ttlSeconds: number): Promise<string | null>;
  release(key: string, token: string): Promise<void>;
}

export interface ParserRunRepository {
  start(parserConfigId: string, isManual: boolean): Promise<{ id: string }>;
  claimQueued(limit: number): Promise<{ id: string; parserConfigId: string }[]>;
  finish(
    runId: string,
    result: {
      status: "SUCCESS" | "PARTIAL" | "FAILED" | "SKIPPED_LOCKED";
      topicsFound: number;
      topicsNew: number;
      topicsSkipped: number;
      messagesNew: number;
      errorText: string | null;
    },
  ): Promise<void>;
}

export interface MemberDirectory {
  findByForumUsername(serverId: string, forumUsername: string): Promise<AssigneeRecord | null>;
}

// Уведомления, которые можно слать через вебхук.
export const WEBHOOK_EVENTS: ReadonlySet<string> = new Set([
  "CASE_CREATED",
  "JUDGE_ASSIGNED",
  "HEARING_SCHEDULED",
  "CASE_MESSAGE",
  "CASE_STALE",
  "DEADLINE_SOON",
  "DEADLINE_OVERDUE",
  "SECRETARY_ASSIGNED",
  "COLLEGIAL_JUDGE_ASSIGNED",
]);

export interface PendingNotificationRecord {
  id: string;
  skipReason?: string | null;
  serverId: string;
  eventType: string;
  dedupeKey: string;
  payload: Record<string, unknown>;
  attempts: number;
  channelId: string | null;
  channelKind: "TEXT" | "FORUM";
  mentions: string[];
  isEnabled: boolean;
  webhookUrl?: string | null;
  text?: string | null;
}

export interface NotificationRepository extends NotificationOutbox {
  claimPending(limit: number, now: Date): Promise<PendingNotificationRecord[]>;
  markSent(id: string, discordMessageId: string | null, channelId?: string | null): Promise<void>;
  markFailed(id: string, error: string, retryAt: Date | null): Promise<void>;
  markSkipped(id: string, reason: string): Promise<void>;
  markAwaitingChannel(id: string, reason: string): Promise<void>;
  reapStale(
    now: Date,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<{ requeued: number; deadLettered: number }>;
}

export type AssignmentRole = "JUDGE" | "SECRETARY" | "ASSISTANT" | "OBSERVER";

export const ASSIGNMENT_ROLE_LABELS: Record<AssignmentRole, string> = {
  JUDGE: "Судья",
  SECRETARY: "Секретарь",
  ASSISTANT: "Помощник",
  OBSERVER: "Наблюдатель",
};

export interface CaseCardView {
  id: string;
  serverId: string;
  title: string;
  url: string;
  statusName: string | null;
  statusColor: string | null;
  assignees: { discordUserId: string; displayName: string | null; role: AssignmentRole }[];
  embedChannelId: string | null;
  embedMessageId: string | null;
  cardSuppressed: boolean;
}

// Данные карточки дела.
export interface CaseInfoRepository {
  rememberAssignmentMessage(caseId: string, channelId: string, messageId: string): Promise<void>;
  forgetAssignmentMessage(caseId: string): Promise<void>;
  hasQueuedAssignment?(caseId: string): Promise<boolean>;
  getCaseInfo(caseId: string): Promise<{
    serverId: string;
    caseTitle: string;
    caseUrl: string;
    authorName?: string | null;
    postedAt?: Date | null;
    assignmentChannelId: string | null;
    assignmentMessageId: string | null;
    presidingJudgeDiscordId: string | null;
    presidingJudgeName: string | null;
    assignedAt: Date | null;
    statusName: string | null;
    statusState?: { isDefault: boolean; isTerminal: boolean; statKind: string } | null;
    isCollegial: boolean;
    panelJudges: { discordUserId: string; displayName: string }[];
    secretaries: { discordUserId: string; displayName: string }[];
    hearingAt: Date | null;
    hearingPlace: string | null;
    hearingIsOpen: boolean;
    hearingCard: { channelId: string; messageId: string } | null;
    hearingNotice: { channelId: string; messageId: string } | null;
    parties: Record<PartySide, CaseParty[]>;
  } | null>;
  saveParties(caseId: string, parties: Partial<Record<PartySide, CaseParty[]>>): Promise<void>;
  rememberHearingMessages(
    caseId: string,
    messages: {
      card?: { channelId: string; messageId: string } | null;
      notice?: { channelId: string; messageId: string } | null;
    },
  ): Promise<void>;
}

export interface CaseParty {
  displayName: string;
  discordUserId: string | null;
}

export type PartySide = "PLAINTIFF" | "PROSECUTOR" | "DEFENDANT";

export interface CaseCardRepository {
  getCard(caseId: string): Promise<CaseCardView | null>;
  rememberEmbed(caseId: string, channelId: string, messageId: string): Promise<void>;
  suppressCard(caseId: string): Promise<void>;
  forgetEmbedByMessage(messageId: string): Promise<{ caseId: string } | null>;
  resolveServerId(caseId: string): Promise<string | null>;
}

export interface ParserConfigRecord {
  id: string;
  serverId: string;
  name: string;
  adapter: string;
  baseUrl: string;
  sectionUrl: string;
  intervalSeconds: number;
  isEnabled: boolean;
  selectors: Record<string, string>;
  maxPages: number;
  threadMaxPages: number;
  includeSticky: boolean;
  addToCases: boolean;
  requestTimeoutMs: number;
  userAgent: string | null;
  consecutiveFailures: number;
  defaultStatusId: string | null;
  deadlineHours: number;
  displayName: string;
  notifyEnabled: boolean;
  notifyChannelId: string | null;
  notifyWebhookUrl: string | null;
  notifyText: string | null;
  forumChannelId: string | null;
  forumWebhookUrl: string | null;
  forumText: string | null;
  forumMentions: string[];
  notifyMentions: string[];
}

// Роли Discord.
export const ROLE_BINDING = {
  chairman: "chairman",
  deputyChairman: "deputy_chairman",
  decisions: "decisions",
  hearingGuards: "hearing_guards",
  legacySupervisors: "supervisors",
} as const;

export interface RoleBindingRepository {
  get(serverId: string, key: string): Promise<string[]>;
  set(serverId: string, key: string, roleIds: string[]): Promise<void>;
}

// Окончательное ли решение.
export const isFinalDecision = (status: {
  requiresApproval?: boolean;
  isTerminal?: boolean;
}): boolean => Boolean(status.requiresApproval || status.isTerminal);

export async function supervisorRoleIds(
  roles: RoleBindingRepository,
  serverId: string,
): Promise<string[]> {
  const [chairman, deputies, legacy] = await Promise.all([
    roles.get(serverId, ROLE_BINDING.chairman),
    roles.get(serverId, ROLE_BINDING.deputyChairman),
    roles.get(serverId, ROLE_BINDING.legacySupervisors),
  ]);

  return [...new Set([...chairman, ...deputies, ...legacy])];
}

export const CHANNEL_BINDING = {
  staffBoard: "staff_board",
  caseCards: "case_cards",
  approvals: "approvals",
  decisions: "decisions",
  workloadBoard: "workload_board",
} as const;

export interface ChannelBindingRecord {
  key: string;
  channelId: string | null;
  webhookUrl?: string | null;
  messageId: string | null;
}

export interface ChannelBindingRepository {
  get(serverId: string, key: string): Promise<ChannelBindingRecord | null>;
  list(serverId: string): Promise<ChannelBindingRecord[]>;
  set(serverId: string, key: string, channelId: string): Promise<void>;
  setWebhook?(serverId: string, key: string, webhookUrl: string): Promise<void>;
  rememberMessage(serverId: string, key: string, messageId: string | null): Promise<void>;
  remove(serverId: string, key: string): Promise<void>;
}

export interface StaffPositionView {
  id: string;
  name: string;
  sortOrder: number;
  displayOptions: { emoji?: string; hideWhenEmpty?: boolean };
  members: { memberId: string; discordUserId: string; displayName: string | null }[];
}

export interface StaffBoardRepository {
  listPositions(serverId: string): Promise<StaffPositionView[]>;
}

export interface WorkloadEntry {
  memberId: string;
  discordUserId: string;
  displayName: string;
  positionName: string | null;
  positionOrder: number;
  cases: {
    caseId: string;
    label: string;
    url: string;
    statusName: string | null;
    isOverdue: boolean;
  }[];
}

export interface WorkloadRepository {
  listActive(serverId: string): Promise<WorkloadEntry[]>;
}

export interface ParserConfigRepository {
  listEnabled(): Promise<ParserConfigRecord[]>;
  getById(id: string): Promise<ParserConfigRecord | null>;
}

export type { ForumPost, ForumThreadSummary };

// Деньги в центах.
export type Cents = number;

export type FinancialOperationType =
  | "LEGAL_REHABILITATION"
  | "PAROLE"
  | "CLAIM"
  | "BONUS"
  | "ADJUSTMENT";

export interface FinancialOperationRecord {
  id: string;
  serverId: string;
  type: FinancialOperationType;
  status: "POSTED" | "REVERSED";
  memberId: string | null;
  amountTotal: Cents;
  amountOrganization: Cents;
  amountEmployee: Cents;
  organizationPercent: number;
  idempotencyKey: string;
  caseId: string | null;
  occurredAt: Date;
}

export interface CreateFinancialOperationInput {
  serverId: string;
  type: FinancialOperationType;
  memberId: string | null;
  amountTotal: Cents;
  amountOrganization: Cents;
  amountEmployee: Cents;
  organizationPercent: number;
  idempotencyKey: string;
  source: "discord" | "panel" | "system";
  caseId?: string | null;
  rehabilitationId?: string | null;
  paroleId?: string | null;
  bonusPayoutId?: string | null;
  comment?: string | null;
  createdById?: string | null;
  occurredAt: Date;
}

export interface FinancialOperationRepository {
  createIfAbsent(
    input: CreateFinancialOperationInput,
  ): Promise<UpsertResult<FinancialOperationRecord>>;

  findByIdempotencyKey(
    serverId: string,
    idempotencyKey: string,
  ): Promise<FinancialOperationRecord | null>;

  reverse(id: string, reason: string, reversedById: string | null): Promise<void>;
}

export interface EconomySettingsRecord {
  organizationPercent: number;
  currency: string;
}

export interface EconomySettingsRepository {
  get(serverId: string): Promise<EconomySettingsRecord | null>;
}

export interface ServicePriceRecord {
  key: string;
  name: string;
  price: Cents;
  isActive: boolean;
}

export interface ServicePriceRepository {
  current(serverId: string, key: string): Promise<ServicePriceRecord | null>;
}

// Объекты бота в Discord.
export const DISCORD_ARTIFACT_KINDS = [
  "STAFF_BOARD",
  "WORKLOAD_BOARD",
  "CASE_CARD",
  "CASE_THREAD",
  "ASSIGNMENT_MESSAGE",
  "HEARING_CARD",
  "HEARING_NOTICE",
  "APPROVAL_REQUEST",
  "DECISION_ANNOUNCEMENT",
  "STATUS_PING",
  "NOTIFICATION",
  "REHABILITATION_POST",
  "PAROLE_POST",
] as const;

export type DiscordArtifactKind = (typeof DISCORD_ARTIFACT_KINDS)[number];

export interface ArtifactTrack {
  serverId: string;
  kind: DiscordArtifactKind;
  slot?: string | null;
  label: string;
  caseId?: string | null;
  entityId?: string | null;
}

export interface RecordArtifactInput extends ArtifactTrack {
  channelId: string;
  parentChannelId?: string | null;
  messageId: string | null;
  threadId?: string | null;
  body: unknown;
  restoredFromId?: string | null;
}

export interface ArtifactRecorder {
  record(input: RecordArtifactInput): Promise<void>;
}
