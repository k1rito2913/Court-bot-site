export const PENALTY_KINDS = [
  { id: "PRISON", label: "Лишение свободы" },
  { id: "FINE", label: "Штраф" },
  { id: "LABOR", label: "Обязательные работы" },
  { id: "PROBATION", label: "Условный срок" },
  { id: "LICENSE", label: "Лишение лицензии / права" },
  { id: "AA", label: "Административный арест" },
] as const;

export type Sentence = {
  kind: string;
  term: string;
  fine: string;
  extra: string;
};

export function emptySentence(): Sentence {
  return { kind: "PRISON", term: "", fine: "", extra: "" };
}

export function sentenceText(sentence?: Sentence | null) {
  if (!sentence) return "";
  const kind = PENALTY_KINDS.find((item) => item.id === sentence.kind)?.label || sentence.kind;
  return [kind, sentence.term, sentence.fine && `штраф ${sentence.fine}`, sentence.extra].filter(Boolean).join(" · ");
}

export const MOTION_STATUSES: Record<string, string> = {
  FILED: "Подано",
  GRANTED: "Удовлетворено",
  DENIED: "Отказано",
};
