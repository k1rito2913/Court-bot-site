-- Раздел форума может слать новые темы через вебхук и со своим текстом.
ALTER TABLE "moderation"."parser_configs"
  ADD COLUMN "notify_webhook_url" TEXT,
  ADD COLUMN "notify_text" TEXT,
  ADD COLUMN "forum_webhook_url" TEXT,
  ADD COLUMN "forum_text" TEXT,
  ADD COLUMN "forum_mentions" JSONB NOT NULL DEFAULT '[]';
