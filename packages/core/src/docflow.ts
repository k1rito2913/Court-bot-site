// Общие заметки на схеме документооборота могут содержать многострочные объявления.
export const MAX_DOCFLOW_NOTE_LENGTH = 10_000;

export function docflowNoteError(text: string): string | null {
  if (text.length > MAX_DOCFLOW_NOTE_LENGTH) return `В заметке не может быть больше ${MAX_DOCFLOW_NOTE_LENGTH.toLocaleString("ru-RU")} символов`;
  return null;
}

// В журнале нужна короткая подпись. В самой заметке и в снимке для восстановления остаётся весь текст.
export function docflowNodeCaption(title: string): string {
  const chars = Array.from(title.replace(/\s+/gu, " ").trim());
  return chars.length <= 120 ? chars.join("") : `${chars.slice(0, 119).join("")}…`;
}
