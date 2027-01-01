-- Сохраняем способ доставки и отключённые уведомления действующих серверов.
-- Текст просрочки к предварительному предупреждению не подходит.
INSERT INTO "discord"."notification_settings"
  ("id", "server_id", "event_type", "channel_id", "channel_kind", "is_enabled", "mentions", "webhook_url", "updated_at")
SELECT gen_random_uuid(), "server_id", 'DEADLINE_SOON', "channel_id", "channel_kind",
       "is_enabled", "mentions", "webhook_url", CURRENT_TIMESTAMP
FROM "discord"."notification_settings"
WHERE "event_type" = 'DEADLINE_OVERDUE'
ON CONFLICT ("server_id", "event_type") DO NOTHING;

-- Старый обработчик выставлял первый уровень без постановки сообщения в очередь.
UPDATE "moderation"."deadlines" d
SET "escalation_level" = 0, "notified_at" = NULL, "updated_at" = CURRENT_TIMESTAMP
WHERE d."state" = 'PENDING' AND d."escalation_level" = 1
  AND d."due_at" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
  AND NOT EXISTS (
    SELECT 1 FROM "discord"."notifications" n
    WHERE n."server_id" = d."server_id"
      AND n."dedupe_key" = 'deadline:' || d."id"::text || ':level:1'
  );
