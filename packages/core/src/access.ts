import { computeSiteAccess } from "./site-access";
import {
  DEPUTY_PERMISSIONS,
  deputyPermissionsOf,
  plainExtraScopes,
  type DeputyPermission,
} from "./deputy-permissions";

export * from "./deputy-permissions";
// Права доступа.

export { isDiscordId } from "@court/shared";

export const ACCESS_ROLES = ["DEVELOPER", "LEADER", "DEPUTY_LEADER"] as const;
export type AccessRole = (typeof ACCESS_ROLES)[number];

const RANK: Record<AccessRole, number> = {
  DEVELOPER: 0,
  LEADER: 1,
  DEPUTY_LEADER: 2,
};

export const ROLE_LABELS: Record<AccessRole, string> = {
  DEVELOPER: "",
  LEADER: "Лидер",
  DEPUTY_LEADER: "Зам. лидера",
};

// Все права.
export const SCOPES = {
  casesView: "cases.view",
  casesManage: "cases.manage",
  staffView: "staff.view",
  staffManage: "staff.manage",
  statusesManage: "statuses.manage",
  parserManage: "parser.manage",
  settingsManage: "settings.manage",
  accessManage: "access.manage",
  logsView: "logs.view",
  auditView: "audit.view",
  serversView: "servers.view",
  approvalsDecide: "approvals.decide",
  reportsPublish: "reports.publish",
  economyView: "economy.view",
  economyIssue: "economy.issue",
  economyManage: "economy.manage",
  docflowManage: "docflow.manage",
  auditRestore: "audit.restore",
} as const;

export type Scope = (typeof SCOPES)[keyof typeof SCOPES];

export const SCOPE_LABELS: Record<Scope, string> = {
  [SCOPES.casesView]: "Просмотр обращений",
  [SCOPES.casesManage]: "Управление обращениями",
  [SCOPES.staffView]: "Просмотр состава",
  [SCOPES.staffManage]: "Управление составом",
  [SCOPES.statusesManage]: "Управление статусами",
  [SCOPES.parserManage]: "Настройка парсера",
  [SCOPES.settingsManage]: "Настройки сервера",
  [SCOPES.accessManage]: "Выдача доступов",
  [SCOPES.logsView]: "Технический журнал",
  [SCOPES.auditView]: "Журнал действий",
  [SCOPES.serversView]: "Все Discord-серверы",
  [SCOPES.approvalsDecide]: "Подтверждение решений",
  [SCOPES.reportsPublish]: "Публикация отчётов",
  [SCOPES.economyView]: "Просмотр экономики",
  [SCOPES.economyIssue]: "Отметка о выдаче премий",
  [SCOPES.economyManage]: "Управление экономикой",
  [SCOPES.docflowManage]: "Документооборот",
  [SCOPES.auditRestore]: "Восстановление из журнала",
};

const DEPUTY_BASE_SCOPES: Scope[] = [SCOPES.casesView, SCOPES.staffView];

export const DEPUTY_PERMISSION_SCOPES: Record<DeputyPermission, Scope[]> = {
  workspace: [
    SCOPES.casesManage,
    SCOPES.staffManage,
    SCOPES.statusesManage,
    SCOPES.parserManage,
    SCOPES.settingsManage,
    SCOPES.approvalsDecide,
    SCOPES.reportsPublish,
  ],
  docflow: [SCOPES.docflowManage],
  economy: [SCOPES.economyView, SCOPES.economyIssue, SCOPES.economyManage],
  audit: [SCOPES.auditView, SCOPES.auditRestore],
  management: [SCOPES.accessManage],
};

const DEPUTY_SCOPES: Scope[] = [...new Set([...DEPUTY_BASE_SCOPES, ...DEPUTY_PERMISSIONS.flatMap((p) => DEPUTY_PERMISSION_SCOPES[p])])];

const LEADER_SCOPES: Scope[] = [...DEPUTY_SCOPES];

const DEVELOPER_SCOPES: Scope[] = [...LEADER_SCOPES, SCOPES.logsView, SCOPES.serversView];

export const ROLE_SCOPES: Record<AccessRole, Scope[]> = {
  DEVELOPER: DEVELOPER_SCOPES,
  LEADER: LEADER_SCOPES,
  DEPUTY_LEADER: DEPUTY_SCOPES,
};

export interface AccessGrant {
  role: AccessRole;
  extraScopes: string[];
}

function deputyScopes(extraScopes: unknown): Scope[] {
  const fromPermissions = deputyPermissionsOf(extraScopes).flatMap((p) => DEPUTY_PERMISSION_SCOPES[p]);
  return [...new Set([...DEPUTY_BASE_SCOPES, ...fromPermissions])];
}

function roleScopes(grant: AccessGrant): Scope[] {
  if (grant.role === "DEPUTY_LEADER") return deputyScopes(grant.extraScopes);
  return ROLE_SCOPES[grant.role];
}

export function can(grant: AccessGrant, scope: Scope): boolean {
  if (roleScopes(grant).includes(scope)) return true;
  return grant.role !== "DEVELOPER" && plainExtraScopes(grant.extraScopes).includes(scope);
}

export function effectiveScopes(grant: AccessGrant): string[] {
  return [...new Set([...(roleScopes(grant) as string[]), ...plainExtraScopes(grant.extraScopes)])];
}

export function deputyPermissionsOfGrant(grant: AccessGrant): DeputyPermission[] {
  if (grant.role === "DEPUTY_LEADER") return deputyPermissionsOf(grant.extraScopes);
  return [...DEPUTY_PERMISSIONS];
}

export function grantableDeputyPermissions(actor: AccessGrant): DeputyPermission[] {
  if (actor.role === "DEVELOPER" || actor.role === "LEADER") return [...DEPUTY_PERMISSIONS];
  if (actor.role === "DEPUTY_LEADER" && can(actor, SCOPES.accessManage)) return deputyPermissionsOf(actor.extraScopes);
  return [];
}

// Может ли actor управлять доступом target.
export function canManageAccess(actor: AccessGrant, target: { role: AccessRole; extraScopes?: unknown }): boolean {
  if (canGrantRole(actor.role, target.role)) return true;
  if (actor.role !== "DEPUTY_LEADER" || target.role !== "DEPUTY_LEADER") return false;
  if (!can(actor, SCOPES.accessManage)) return false;
  const mine = deputyPermissionsOf(actor.extraScopes);
  if (!deputyPermissionsOf(target.extraScopes ?? []).every((p) => mine.includes(p))) return false;
  return plainExtraScopes(target.extraScopes ?? []).every((scope) => can(actor, scope as Scope));
}

export const isAtLeast = (role: AccessRole, minimum: AccessRole): boolean =>
  RANK[role] <= RANK[minimum];

export const PANEL_ROLES: AccessRole[] = ["DEVELOPER", "LEADER", "DEPUTY_LEADER"];

export const canUsePanel = (role: AccessRole): boolean => PANEL_ROLES.includes(role);

export function canGrantRole(actor: AccessRole, target: AccessRole): boolean {
  if (target === "DEVELOPER") return false;
  return RANK[actor] < RANK[target];
}

export const grantableRoles = (actor: AccessRole): AccessRole[] =>
  ACCESS_ROLES.filter((role) => canGrantRole(actor, role));

// Доступ к сайту.
export function hasSiteAccess(input: {
  isDeveloper: boolean;
  role: AccessRole | null;
  inRoster: boolean;
}): boolean {
  return (
    computeSiteAccess({
      isDeveloper: input.isDeveloper,
      permissionRole: input.role,
      inRoster: input.inRoster,
      positions: [],
    }).level !== "NONE"
  );
}
