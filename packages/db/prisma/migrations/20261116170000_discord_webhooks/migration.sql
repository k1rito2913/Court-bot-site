-- Уведомления и привязки каналов могут работать через вебхук.
ALTER TABLE "discord"."notification_settings"
  ADD COLUMN "webhook_url" TEXT,
  ADD COLUMN "text" TEXT;

ALTER TABLE "discord"."channel_bindings"
  ADD COLUMN "webhook_url" TEXT,
  ALTER COLUMN "channel_id" DROP NOT NULL;
