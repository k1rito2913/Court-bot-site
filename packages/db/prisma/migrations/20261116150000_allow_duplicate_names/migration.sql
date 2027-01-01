-- Статусы и должности могут называться одинаково.
DROP INDEX "moderation"."case_statuses_server_id_name_key";
DROP INDEX "servers"."positions_server_id_name_key";
