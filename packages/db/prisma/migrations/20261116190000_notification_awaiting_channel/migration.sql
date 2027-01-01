-- Уведомление без канала ждёт, пока канал укажут.
ALTER TYPE "public"."NotificationStatus" ADD VALUE 'AWAITING_CHANNEL';
