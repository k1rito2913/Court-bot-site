-- Куда раздел форума сообщает о новых темах.
ALTER TABLE "moderation"."parser_configs"
  ADD COLUMN "notify_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "forum_channel_id" TEXT;
