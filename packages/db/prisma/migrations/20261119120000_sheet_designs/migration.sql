-- Свои шаблоны листа: расположение элементов поверх встроенного оформления.
CREATE TABLE "site"."SheetDesign" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "base" TEXT NOT NULL DEFAULT 'SUPREME',
    "layout" TEXT NOT NULL,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SheetDesign_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SheetDesign_seq_key" ON "site"."SheetDesign"("seq");
