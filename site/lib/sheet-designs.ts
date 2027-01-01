import { parseStyleRef } from "@court/core/document-styles";
import { normalizeLayout, type SheetLayout } from "@court/core/sheet-layout";
import { prisma } from "@/lib/prisma";

// Свой шаблон листа по записи оформления «ОСНОВА#номер». Если шаблон удалён, лист рисуется встроенным оформлением основы.
export async function sheetLayoutFor(style: string | null | undefined): Promise<SheetLayout | null> {
  const { design } = parseStyleRef(style);
  if (design === null) return null;
  const row = await prisma.sheetDesign.findUnique({ where: { seq: design }, select: { layout: true } });
  return row ? normalizeLayout(row.layout) : null;
}
