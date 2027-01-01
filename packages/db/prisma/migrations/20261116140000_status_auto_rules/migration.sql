-- Значок статуса больше не выбирается.
ALTER TABLE "moderation"."case_statuses" DROP COLUMN "icon";

-- Свойства статуса задаёт этап, а не ручные галочки.
UPDATE "moderation"."case_statuses"
   SET "is_terminal" = ("stage" = 'DONE'),
       "requires_approval" = ("stage" = 'DONE'),
       "stat_kind" = CASE
         WHEN "stage" = 'NEW' THEN 'NEUTRAL'::"public"."StatKind"
         WHEN "stage" = 'IN_PROGRESS' THEN 'ACCEPTED'::"public"."StatKind"
         WHEN "stat_kind" IN ('RESOLVED', 'REJECTED') THEN "stat_kind"
         ELSE 'RESOLVED'::"public"."StatKind"
       END;

-- Порядок — этапы подряд; новым обращениям ставится самый верхний статус.
WITH ranked AS (
  SELECT "id",
         ROW_NUMBER() OVER (
           PARTITION BY "server_id"
           ORDER BY CASE "stage" WHEN 'NEW' THEN 0 WHEN 'IN_PROGRESS' THEN 1 ELSE 2 END,
                    "sort_order", "created_at", "id"
         ) AS "position",
         ROW_NUMBER() OVER (
           PARTITION BY "server_id", "is_archived"
           ORDER BY CASE "stage" WHEN 'NEW' THEN 0 WHEN 'IN_PROGRESS' THEN 1 ELSE 2 END,
                    "sort_order", "created_at", "id"
         ) AS "active_position",
         "is_archived"
    FROM "moderation"."case_statuses"
)
UPDATE "moderation"."case_statuses" AS s
   SET "sort_order" = r."position" * 10,
       "is_default" = (NOT r."is_archived" AND r."active_position" = 1)
  FROM ranked r
 WHERE s."id" = r."id";
