import type { Viewer } from "@/lib/access";
import { ACCESS_LABELS } from "@/lib/access-rules";
import { avatarRef } from "@/lib/avatars";
import { calendarPublicUrl, panelUrl } from "@/lib/env";

export function toSessionUser(v: Viewer) {
  return {
    user: {
      id: v.userId,
      discordUserId: v.discordUserId,
      username: v.username,
      name: v.displayName,
      avatarUrl: avatarRef({ discordUserId: v.discordUserId, avatarUrl: v.avatarUrl }),
      role: v.legacyRole,
      position: v.profile.position,
      positions: v.positions,
      documentStyle: v.profile.documentStyle,
      signatureImage: v.profile.signatureImage,
      honorable: v.profile.honorable,
      honorableSeal: v.profile.honorableSeal,
      signerName: v.profile.signerName || v.displayName,
      signerPosition: v.profile.signerPosition ?? v.profile.position,
      lastSeenAt: v.profile.lastSeenAt ? v.profile.lastSeenAt.toISOString() : null,
    },
    access: {
      level: v.level,
      label: ACCESS_LABELS[v.level],
      botRole: v.botRole,
      inRoster: v.inRoster,
      isJudge: v.isJudge,
      isLeadership: v.isLeadership,
      canManageCases: v.canManageCases,
      canDecideApprovals: v.canDecideApprovals,
      canManageStaff: v.canManageStaff,
      canManageSettings: v.canManageSettings,
      canManageTemplates: v.canManageTemplates,
      canManageHonorable: v.canManageHonorable,
    },
    timezone: v.serverTimezone,
    panelUrl: v.canUsePanel ? panelUrl() || null : null,
    calendarUrl: calendarPublicUrl() || (panelUrl() ? "/calendar" : null),
  };
}

export type SessionUser = ReturnType<typeof toSessionUser>;
