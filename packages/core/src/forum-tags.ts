// Теги ветки обращения.
export const FORUM_TAG = {
  distributed: "Распределен",
  review: "На рассмотрении",
  hearing: "Назначен суд",
  completed: "Завершен",
  rejected: "Отказан",
  hasCase: "Есть дело",
  noCase: "Нет дела",
} as const;

export type ForumTagName = (typeof FORUM_TAG)[keyof typeof FORUM_TAG];

export const FORUM_STATUS_TAGS: readonly ForumTagName[] = [
  FORUM_TAG.distributed,
  FORUM_TAG.review,
  FORUM_TAG.hearing,
  FORUM_TAG.completed,
  FORUM_TAG.rejected,
];

export const FORUM_CASE_TAGS: readonly ForumTagName[] = [FORUM_TAG.hasCase, FORUM_TAG.noCase];

export const FORUM_MAX_APPLIED_TAGS = 5;

export interface ForumCaseState {
  status: { isDefault: boolean; isTerminal: boolean; statKind: string } | null;
  hearingAt: Date | null;
}

// Тег состояния.
export function forumStatusTag(state: ForumCaseState): ForumTagName {
  const status = state.status;
  if (status?.statKind === "REJECTED") return FORUM_TAG.rejected;
  if (status && (status.isTerminal || status.statKind === "RESOLVED")) return FORUM_TAG.completed;
  if (state.hearingAt) return FORUM_TAG.hearing;
  if (!status || status.isDefault) return FORUM_TAG.distributed;
  return FORUM_TAG.review;
}

export const normalizeTagName = (name: string): string =>
  name.replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU").replace(/ё/g, "е");

export interface ForumTag {
  id: string;
  name: string;
}

// Теги для ветки.
export function planForumTags(input: { available: readonly ForumTag[]; applied: readonly string[]; statusTag: ForumTagName }): string[] | null {
  const idOf = (name: string): string | null => {
    const wanted = normalizeTagName(name);
    return input.available.find((tag) => normalizeTagName(tag.name) === wanted)?.id ?? null;
  };
  const statusIds = new Set(FORUM_STATUS_TAGS.map(idOf).filter((id): id is string => Boolean(id)));
  const caseIds = new Set(FORUM_CASE_TAGS.map(idOf).filter((id): id is string => Boolean(id)));

  const applied = [...new Set(input.applied)];
  const statusId = idOf(input.statusTag);
  const currentStatus = applied.filter((id) => statusIds.has(id));

  const nextStatus = statusId ? [statusId] : currentStatus;

  const firstMarking = !applied.some((id) => statusIds.has(id) || caseIds.has(id));
  const noCaseId = idOf(FORUM_TAG.noCase);
  const caseTags = applied.filter((id) => caseIds.has(id));
  const nextCase = firstMarking && noCaseId ? [noCaseId] : caseTags;

  const others = applied.filter((id) => !statusIds.has(id) && !caseIds.has(id));
  const next = [...new Set([...nextStatus, ...nextCase, ...others])].slice(0, FORUM_MAX_APPLIED_TAGS);

  const same = next.length === applied.length && next.every((id) => applied.includes(id));
  return same ? null : next;
}
