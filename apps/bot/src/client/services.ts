import type {
  ChannelBindingRepository,
  WorkloadRepository,
  CaseCardRepository,
  CaseCardView,
  CaseRepository,
  Clock,
  DeadlineRepository,
  EventRepository,
  MemberDirectory,
  NotificationOutbox,
} from "@court/core";
import type { AccessRole, RoleBindingRepository, StaffPositionView } from "@court/core";
import type { DiscordSync } from "@court/notifications";

export interface ApprovalDecisionService {
  decide(input: {
    approvalId: string;
    approved: boolean;
    deciderDiscordUserId: string;
    serverId: string;
  }): Promise<{ ok: true; statusName: string } | { ok: false; reason: string }>;
}

// Сервисы для Discord-слоя.
export interface BotServices {
  cases: CaseRepository;
  roles: RoleBindingRepository;
  approvals: ApprovalDecisionService;
  sync: DiscordSync;
  deadlines: DeadlineRepository;
  events: EventRepository;
  outbox: NotificationOutbox;
  members: MemberDirectory;
  caseCards: CaseCardRepository;
  audit: AuditWriter;
  artifacts: import("@court/db").SqlDiscordArtifactRepository;
  journal: import("@court/db").SystemLogger;
  staff: StaffService;
  statuses: StatusService;
  servers: ServerService;
  caseAdmin: CaseAdminService;
  parser: ParserAdminService;
  notifications: NotificationSettingsService;
  bindings: ChannelBindingRepository;
  workload: WorkloadRepository;
  economy: import("./economyService").EconomySubmissionService;
  clock: Clock;
}

export interface AssignableMember {
  memberId: string;
  discordUserId: string;
  displayName: string;
  inStaff: boolean;
}

export type AssignmentKind = "PRESIDING_JUDGE" | "PANEL_JUDGE" | "SECRETARY";

export interface AssignedCaseView {
  caseId: string;
  title: string;
  url: string;
  statusId: string | null;
  statusName: string | null;
  roles: string[];
}

export type AuditWriter = (input: {
  serverId: string;
  actorDiscordId: string | null;
  actorUsername?: string | null;
  actorGlobalName?: string | null;
  actorRole: import("@court/core").AccessRole | null;
  isDeveloper: boolean;
  action: string;
  entity: string;
  entityId?: string | null;
  summary: string;
  before?: unknown;
  after?: unknown;
}) => Promise<void>;

export interface CourtMemberOption {
  memberId: string;
  discordUserId: string;
  displayName: string;
  positions: string[];
}

export interface CaseRoster {
  presidingMemberId: string | null;
  panelMemberIds: string[];
  secretaryMemberId: string | null;
}

export interface CaseAdminService {
  findById(serverId: string, caseId: string): Promise<CaseCardView | null>;
  search(serverId: string, query: string, limit: number): Promise<AssignedCaseView[]>;
  listAssignedTo(serverId: string, discordUserId: string): Promise<AssignedCaseView[]>;
  setCollegial(caseId: string, enabled: boolean): Promise<void>;
  updateHearing(input: {
    serverId: string;
    caseId: string;
    when?: Date | null;
    place?: string;
    actorDiscordUserId?: string;
  }): Promise<{ ok: true; changed: boolean } | { ok: false; reason: string }>;
  getManageState(
    caseId: string,
  ): Promise<{ isCollegial: boolean; hearingAt: Date | null; hearingPlace: string | null } | null>;
  isAssignedTo(caseId: string, discordUserId: string): Promise<boolean>;
  findMemberByDiscordId(serverId: string, discordUserId: string): Promise<AssignableMember | null>;
  listCourtMembers(serverId: string): Promise<CourtMemberOption[]>;
  getRoster(serverId: string, caseId: string): Promise<CaseRoster | null>;
  assign(input: {
    serverId: string;
    caseId: string;
    memberId: string;
    role: "JUDGE" | "SECRETARY";
    actorUserId: string;
    replace: boolean;
  }): Promise<{ assigned: boolean; reason?: string; kind?: AssignmentKind }>;
  addPanelJudge(input: {
    serverId: string;
    caseId: string;
    memberId: string;
    actorUserId: string;
  }): Promise<{ assigned: boolean; reason?: string }>;
  removePanelJudges(input: {
    serverId: string;
    caseId: string;
    actorUserId: string;
  }): Promise<{ removed: number }>;
  unassign(input: {
    serverId: string;
    caseId: string;
    memberId: string;
    actorUserId: string;
  }): Promise<{ removed: number }>;
  setStatus(input: {
    serverId: string;
    caseId: string;
    statusId: string;
    actorUserId: string;
    actorRoleIds?: string[];
  }): Promise<{ changed: boolean; awaitingApproval?: boolean; reason?: string }>;
}

export interface NotificationSettingView {
  eventType: string;
  channelId: string | null;
  isEnabled: boolean;
  mentions: string[];
}

export interface NotificationSettingsService {
  list(serverId: string): Promise<NotificationSettingView[]>;
  setChannel(serverId: string, eventType: string, channelId: string | null): Promise<void>;
  setEnabled(serverId: string, eventType: string, isEnabled: boolean): Promise<void>;
  setChannelForAll(serverId: string, channelId: string): Promise<number>;
}

export interface ParserSectionView {
  id: string;
  name: string;
  baseUrl: string;
  sectionUrl: string;
  adapter: string;
  intervalSeconds: number;
  isEnabled: boolean;
  lastSuccessAt: Date | null;
  lastErrorAt: Date | null;
  lastError: string | null;
  consecutiveFailures: number;
  casesCount: number;
  notifyChannelId: string | null;
  notifyMentions: string[];
  displayName: string;
  lastRun: {
    status: string;
    startedAt: Date;
    topicsFound: number;
    topicsNew: number;
    messagesNew: number;
  } | null;
}

export interface ParserActionResult {
  ok: boolean;
  reason?: string;
}

export interface ParserAdminService {
  list(serverId: string): Promise<ParserSectionView[]>;
  resolve(serverId: string, idOrName?: string | null): Promise<ParserSectionView | null>;
  add(input: {
    serverId: string;
    name: string;
    sectionUrl: string;
  }): Promise<{ section?: ParserSectionView } & ParserActionResult>;
  setSectionUrl(sectionId: string, url: string): Promise<void>;
  setInterval(sectionId: string, seconds: number): Promise<void>;
  setEnabled(sectionId: string, isEnabled: boolean): Promise<void>;
  setNotification(
    sectionId: string,
    patch: { channelId?: string; mentions?: string[]; displayName?: string },
  ): Promise<void>;
  remove(sectionId: string): Promise<{ deletedCases: number }>;
  testConnection(
    sectionId: string,
  ): Promise<{ ok: boolean; message: string; threadsDetected: number; durationMs: number }>;
  requestRun(sectionId: string, actorUserId: string): Promise<ParserActionResult>;
}



export interface StaffService {
  listPositions(serverId: string): Promise<StaffPositionView[]>;
  createPosition(serverId: string, name: string, sortOrder?: number): Promise<StaffPositionView>;
  renamePosition(positionId: string, name: string): Promise<void>;
  deletePosition(positionId: string): Promise<void>;
  reorderPositions(serverId: string, orderedIds: string[]): Promise<void>;
  addMember(input: {
    positionId: string;
    discordUserId: string;
    addedBy: string;
    forumUsername?: string | null;
    username?: string;
    displayName?: string | null;
  }): Promise<void>;
  removeMember(positionId: string, memberId: string): Promise<void>;
}

export interface StatusView {
  id: string;
  name: string;
  color: string;
  isTerminal: boolean;
  requiresApproval: boolean;
}

export interface StatusService {
  list(serverId: string): Promise<StatusView[]>;
}

export interface ServerSettingsView {
  id: string;
  discordGuildId: string;
  defaultDeadlineHours: number;
  allowAssignOutsideStaff: boolean;
  channelMoveLock: boolean;
  lockedCategoryIds: string[];
}

export interface AccessContext {
  isDeveloper: boolean;
  isGuildAdmin: boolean;
}

export interface ServerService {
  ensureRegistered(
    discordGuildId: string,
    name: string,
    ownerDiscordId?: string,
  ): Promise<ServerSettingsView>;
  markLeft(discordGuildId: string): Promise<void>;
  getByGuildId(discordGuildId: string): Promise<ServerSettingsView | null>;
  isStaffMember(discordGuildId: string, discordUserId: string): Promise<boolean>;
  resolveRole(
    discordGuildId: string,
    discordUserId: string,
    context: { isDeveloper: boolean; isGuildAdmin: boolean },
  ): Promise<import("@court/core").AccessRole | null>;
  hasScope(
    discordGuildId: string,
    discordUserId: string,
    scope: string,
    context: AccessContext,
  ): Promise<boolean>;
  resolveAccess(
    discordGuildId: string,
    discordUser: { id: string; username: string },
    context: AccessContext,
  ): Promise<{ serverId: string; role: AccessRole | null }>;
  grantRole(input: {
    discordGuildId: string;
    actorRole: AccessRole;
    actorUserId: string;
    targetDiscordUserId: string;
    targetUsername: string;
    role: AccessRole;
  }): Promise<{ granted: boolean; reason?: string }>;
  revokeAccess(input: {
    discordGuildId: string;
    actorRole: AccessRole;
    actorUserId: string;
    targetDiscordUserId: string;
  }): Promise<{ revoked: boolean; role?: AccessRole; reason?: string }>;
  listAccess(discordGuildId: string): Promise<
    { discordUserId: string; username: string; role: AccessRole }[]
  >;
}
