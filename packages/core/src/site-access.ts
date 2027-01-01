import { deputyPermissionsOf, type DeputyPermission } from "./deputy-permissions";

export type SiteAccessLevel = "DEVELOPER" | "LEADER" | "DEPUTY_LEADER" | "JUDGE" | "NONE";

export type SiteAccessInput = {
  isDeveloper: boolean;
  permissionRole: string | null;
  inRoster: boolean;
  positions: string[];
  permissionScopes?: unknown;
};

export type SiteAccessFlags = {
  level: SiteAccessLevel;
  botRole: string | null;
  isJudge: boolean;
  isLeadership: boolean;
  canManageCases: boolean;
  canDecideApprovals: boolean;
  canManageStaff: boolean;
  canManageSettings: boolean;
  canManageTemplates: boolean;
  canManageHonorable: boolean;
  legacyRole: string;
};

export const SITE_ACCESS_LABELS: Record<SiteAccessLevel, string> = {
  DEVELOPER: "",
  LEADER: "Лидер",
  DEPUTY_LEADER: "Заместитель лидера",
  JUDGE: "Судья",
  NONE: "Нет доступа",
};

export function computeSiteAccess(input: SiteAccessInput): SiteAccessFlags {
  let botRole: string | null = input.permissionRole;
  if (input.isDeveloper) botRole = "DEVELOPER";

  const level: SiteAccessLevel =
    botRole === "DEVELOPER" ? "DEVELOPER" : botRole === "LEADER" ? "LEADER" : botRole === "DEPUTY_LEADER" ? "DEPUTY_LEADER" : input.inRoster ? "JUDGE" : "NONE";
  const isLeadership = level === "DEVELOPER" || level === "LEADER" || level === "DEPUTY_LEADER";
  const deputy = level === "DEPUTY_LEADER" ? deputyPermissionsOf(input.permissionScopes) : [];
  const granted = (permission: DeputyPermission) => level === "DEVELOPER" || level === "LEADER" || deputy.includes(permission);
  const workspace = granted("workspace");
  return {
    level,
    botRole,
    isJudge: level !== "NONE",
    isLeadership,
    canManageCases: workspace,
    canDecideApprovals: workspace,
    canManageStaff: workspace,
    canManageSettings: workspace,
    canManageTemplates: granted("docflow"),
    canManageHonorable: workspace,
    legacyRole: legacyRoleFor(level, input.positions),
  };
}

export function legacyRoleFor(level: SiteAccessLevel, positions: string[]) {
  if (level === "DEVELOPER") return "ADMIN";
  if (level === "LEADER" || level === "DEPUTY_LEADER") return "CHIEF_JUDGE";
  if (level === "NONE") return "GUEST";
  const federal = positions.length > 0 && positions.every((p) => /федерал/i.test(p));
  return federal ? "FEDERAL_JUDGE" : "SUPREME_JUDGE";
}

export function parseCourtGuildIds(raw: string | null | undefined): string[] {
  const ids = (raw ?? "")
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => /^\d{17,20}$/.test(part));
  return [...new Set(ids)];
}

const LEVEL_RANK: Record<SiteAccessLevel, number> = { DEVELOPER: 4, LEADER: 3, DEPUTY_LEADER: 2, JUDGE: 1, NONE: 0 };

// Доступ по нескольким серверам.
export function bestSiteAccess(inputs: SiteAccessInput[]): { flags: SiteAccessFlags; index: number } {
  const positions = [...new Set(inputs.flatMap((input) => input.positions))];
  let best: { flags: SiteAccessFlags; index: number } | null = null;
  for (const [index, input] of inputs.entries()) {
    const scoped = index === 0 ? input : { ...input, permissionRole: null, permissionScopes: undefined, inRoster: input.inRoster || Boolean(input.permissionRole) };
    const flags = computeSiteAccess({ ...scoped, positions });
    if (!best || LEVEL_RANK[flags.level] > LEVEL_RANK[best.flags.level]) best = { flags, index };
  }
  return best ?? { flags: computeSiteAccess({ isDeveloper: false, permissionRole: null, inRoster: false, positions }), index: -1 };
}
