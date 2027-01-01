import type { PrismaClient } from "./generated/client";
import { notifyOutbox } from "./outbox-signal";

// Канал указан — ждавшие его уведомления уходят в очередь.
export async function releaseAwaitingNotifications(
  prisma: PrismaClient,
  serverId: string,
  eventTypes?: string[],
): Promise<number> {
  const ready = await prisma.notificationSetting.findMany({
    where: {
      serverId,
      isEnabled: true,
      OR: [{ channelId: { not: null } }, { webhookUrl: { not: null } }],
      ...(eventTypes ? { eventType: { in: eventTypes } } : {}),
    },
    select: { eventType: true },
  });
  if (ready.length === 0) return 0;

  const released = await prisma.notification.updateMany({
    where: { serverId, status: "AWAITING_CHANNEL", eventType: { in: ready.map((s) => s.eventType) } },
    data: { status: "PENDING", scheduledFor: new Date(), lastError: null },
  });
  if (released.count > 0) notifyOutbox(prisma);
  return released.count;
}
