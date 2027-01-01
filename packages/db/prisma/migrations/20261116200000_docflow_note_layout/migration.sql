-- Ширина и выравнивание текста заметки.
ALTER TABLE "site"."FlowNode"
  ADD COLUMN "width" INTEGER,
  ADD COLUMN "textAlign" TEXT;
