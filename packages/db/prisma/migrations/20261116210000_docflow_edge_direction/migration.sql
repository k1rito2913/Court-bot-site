-- Связи из панели сохранялись задом наперёд (тянули от точки-конца).
-- Разворачиваем те, у которых начало стоит ниже конца: родитель всегда выше потомка.
UPDATE "site"."FlowEdge" e
   SET "sourceId" = e."targetId",
       "targetId" = e."sourceId",
       "sourceHandle" = e."targetHandle",
       "targetHandle" = e."sourceHandle"
  FROM "site"."FlowNode" s, "site"."FlowNode" t
 WHERE s.id = e."sourceId"
   AND t.id = e."targetId"
   AND s."posY" IS NOT NULL
   AND t."posY" IS NOT NULL
   AND s."posY" > t."posY";
