import type { PrismaClient } from "./generated/client";

// Свойства задаёт этап: верхний — для новых обращений, завершённые закрывают сроки и требуют подтверждения.
export const DEFAULT_STATUSES = [
  { name: "Новое обращение", color: "5865F2", sortOrder: 10, stage: "NEW" as const, isDefault: true, statKind: "NEUTRAL" as const },
  { name: "На рассмотрении", color: "FEE75C", sortOrder: 20, stage: "IN_PROGRESS" as const, statKind: "ACCEPTED" as const },
  { name: "Принято к производству", color: "3BA55D", sortOrder: 30, stage: "IN_PROGRESS" as const, statKind: "ACCEPTED" as const },
  { name: "Требуется уточнение", color: "FAA81A", sortOrder: 40, stage: "IN_PROGRESS" as const, statKind: "ACCEPTED" as const },
  { name: "Назначено рассмотрение", color: "5865F2", sortOrder: 50, stage: "IN_PROGRESS" as const, statKind: "ACCEPTED" as const },
  {
    name: "Рассмотрено",
    color: "2ECC71",
    sortOrder: 60,
    stage: "DONE" as const,
    isTerminal: true,
    requiresApproval: true,
    statKind: "RESOLVED" as const,
  },
  {
    name: "Отклонено",
    color: "ED4245",
    sortOrder: 70,
    stage: "DONE" as const,
    isTerminal: true,
    requiresApproval: true,
    statKind: "REJECTED" as const,
  },
];

export const NOTIFICATION_EVENT_TYPES = [
  "CASE_CREATED",
  "CASE_MESSAGE",
  "JUDGE_ASSIGNED",
  "SECRETARY_ASSIGNED",
  "COLLEGIAL_JUDGE_ASSIGNED",
  "HEARING_SCHEDULED",
  "CASE_STALE",
  "DEADLINE_SOON",
  "DEADLINE_OVERDUE",
  "PARSER_ERROR",
  "PARSER_RECOVERED",
];

const STATUSES_SEEDED_KEY = "defaultStatusesSeeded";

export async function seedServerDefaults(prisma: PrismaClient, serverId: string): Promise<void> {
  await seedDefaultStatusesOnce(prisma, serverId);

  for (const eventType of NOTIFICATION_EVENT_TYPES) {
    await prisma.notificationSetting.upsert({
      where: { serverId_eventType: { serverId, eventType } },
      update: {},
      create: { serverId, eventType, isEnabled: true },
    });
  }
}

async function seedDefaultStatusesOnce(prisma: PrismaClient, serverId: string): Promise<void> {
  const server = await prisma.server.findUnique({ where: { id: serverId }, select: { settings: true } });
  if (!server) return;
  const settings =
    server.settings && typeof server.settings === "object" && !Array.isArray(server.settings)
      ? (server.settings as Record<string, unknown>)
      : {};
  if (settings[STATUSES_SEEDED_KEY] === true) return;

  const existing = await prisma.caseStatus.count({ where: { serverId } });
  if (existing === 0) {
    await prisma.caseStatus.createMany({
      data: DEFAULT_STATUSES.map((status) => ({ serverId, ...status })),
      skipDuplicates: true,
    });
  }

  await prisma.server.update({
    where: { id: serverId },
    data: { settings: { ...settings, [STATUSES_SEEDED_KEY]: true } },
  });
}
