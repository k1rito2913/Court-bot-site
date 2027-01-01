-- Этапы статусов и значок вместо цветной точки.
CREATE TYPE "public"."StatusStage" AS ENUM ('NEW', 'IN_PROGRESS', 'DONE');

ALTER TABLE "moderation"."case_statuses"
  ADD COLUMN "stage" "public"."StatusStage" NOT NULL DEFAULT 'IN_PROGRESS',
  ADD COLUMN "icon" TEXT NOT NULL DEFAULT 'clock';

-- Итоговые и «рассмотрено/отклонено» — завершённые, статус по умолчанию — новые.
UPDATE "moderation"."case_statuses"
   SET "stage" = 'DONE',
       "icon" = CASE WHEN "stat_kind" = 'REJECTED' THEN 'x-circle' ELSE 'check-circle' END
 WHERE "is_terminal" OR "stat_kind" IN ('RESOLVED', 'REJECTED');

UPDATE "moderation"."case_statuses"
   SET "stage" = 'NEW', "icon" = 'inbox'
 WHERE "is_default" AND "stage" <> 'DONE';
