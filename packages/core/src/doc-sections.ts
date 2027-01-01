// Секции документа: порядок на странице, повторы и разрывы страниц.
// Общие правила для редактора в панели и рабочего места судьи на сайте.
export type SectionLike = { id: string; title: string; newPage?: boolean };

// Порядок секций на странице: сначала преамбула без заголовка, дальше — как в выпадающем списке.
export const SECTION_TITLES = ["", "Установил", "Постановил", "Решил", "Определил"];

export const sectionTitleKey = (title: string): string => title.trim().replace(/[\s:.]+$/, "").toLowerCase();

const RANKS = new Map(SECTION_TITLES.map((title, index) => [sectionTitleKey(title), index]));
// Место секции в порядке страницы; у своих заголовков его нет.
const rankOf = (title: string): number | null => RANKS.get(sectionTitleKey(title)) ?? null;

// Страница, которая начинается с секции start: границы в общем списке (end не входит).
export function pageRange(sections: SectionLike[], start: number): { start: number; end: number } {
  let end = Math.min(sections.length, start + 1);
  while (end < sections.length && !sections[end]!.newPage) end++;
  return { start, end };
}

// Начало страницы, на которой стоит секция index.
export function pageStartOf(sections: SectionLike[], index: number): number {
  let start = Math.max(0, Math.min(index, sections.length - 1));
  while (start > 0 && !sections[start]!.newPage) start--;
  return start;
}

// Заголовки, которых на странице ещё нет: каждая секция на странице одна.
export function freeSectionTitles(pageSections: SectionLike[]): string[] {
  const taken = new Set(pageSections.map((s) => sectionTitleKey(s.title)));
  return SECTION_TITLES.filter((title) => !taken.has(sectionTitleKey(title)));
}

// Куда на странице встаёт секция с таким заголовком: сразу под последней секцией, которая идёт по порядку раньше.
// Свои заголовки порядка не имеют: новая секция их не обходит, а сама такая секция встаёт в конец.
function slotFor(page: SectionLike[], title: string): number {
  const rank = rankOf(title);
  if (rank === null) return page.length;
  let earlier = -1;
  let later = false;
  page.forEach((section, index) => {
    const other = rankOf(section.title);
    if (other === null) return;
    if (other <= rank) earlier = index;
    else later = true;
  });
  if (earlier >= 0) return earlier + 1;
  // Раньше на странице ничего нет: преамбула и всё, что стоит перед уже добавленными секциями, идёт в начало.
  return later || rank === 0 ? 0 : page.length;
}

// Разрыв страницы всегда стоит на первой секции страницы.
function withBreak<T extends SectionLike>(page: T[], broken: boolean): T[] {
  return page.map((section, index) => {
    const { newPage: _dropped, ...rest } = section;
    return (index === 0 && broken ? { ...rest, newPage: true } : rest) as T;
  });
}

// Добавляет секцию на страницу, начинающуюся с pageStart, на её место по порядку.
export function insertSection<T extends SectionLike>(sections: T[], pageStart: number, section: T): T[] {
  if (!sections.length) return [section];
  const { start, end } = pageRange(sections, pageStart);
  const page = sections.slice(start, end);
  const broken = Boolean(page[0]?.newPage);
  const slot = slotFor(page, section.title);
  const next = [...page.slice(0, slot), section, ...page.slice(slot)];
  return [...sections.slice(0, start), ...withBreak(next, broken), ...sections.slice(end)];
}

// Удаляет секцию. Если она открывала страницу, страница остаётся: разрыв переходит к следующей секции.
export function removeSection<T extends SectionLike>(sections: T[], id: string): T[] {
  const index = sections.findIndex((s) => s.id === id);
  if (index < 0) return sections;
  const { start, end } = pageRange(sections, pageStartOf(sections, index));
  const broken = Boolean(sections[start]!.newPage);
  const page = sections.slice(start, end).filter((s) => s.id !== id);
  return [...sections.slice(0, start), ...withBreak(page, broken), ...sections.slice(end)];
}

// Удаляет страницу вместе со всеми её секциями.
export function removePage<T extends SectionLike>(sections: T[], pageStart: number): T[] {
  const { start, end } = pageRange(sections, pageStart);
  return [...sections.slice(0, start), ...sections.slice(end)];
}

// Заголовок, который задвоится, если страницу, начинающуюся с pageStart, присоединить к предыдущей.
// null — присоединять можно.
export function joinConflict(sections: SectionLike[], pageStart: number): string | null {
  if (pageStart <= 0) return null;
  const previous = sections.slice(pageStartOf(sections, pageStart - 1), pageStart);
  const taken = new Set(previous.filter((s) => rankOf(s.title) !== null).map((s) => sectionTitleKey(s.title)));
  const { start, end } = pageRange(sections, pageStart);
  const clash = sections.slice(start, end).find((s) => rankOf(s.title) !== null && taken.has(sectionTitleKey(s.title)));
  return clash ? clash.title.trim() || "Без заголовка" : null;
}

// Присоединяет страницу к предыдущей: её секции встают на свои места по порядку.
export function joinPage<T extends SectionLike>(sections: T[], pageStart: number): T[] {
  if (pageStart <= 0 || pageStart >= sections.length) return sections;
  const previousStart = pageStartOf(sections, pageStart - 1);
  const { end } = pageRange(sections, pageStart);
  const broken = Boolean(sections[previousStart]!.newPage);
  let merged: T[] = sections.slice(previousStart, pageStart);
  for (const section of sections.slice(pageStart, end)) {
    const slot = slotFor(merged, section.title);
    merged = [...merged.slice(0, slot), section, ...merged.slice(slot)];
  }
  return [...sections.slice(0, previousStart), ...withBreak(merged, broken), ...sections.slice(end)];
}

// Начинает новую страницу с секции index: она и всё, что после неё на странице, переезжает.
export function splitPage<T extends SectionLike>(sections: T[], index: number): T[] {
  if (index <= 0 || index >= sections.length) return sections;
  return sections.map((section, i) => (i === index ? { ...section, newPage: true } : section));
}
