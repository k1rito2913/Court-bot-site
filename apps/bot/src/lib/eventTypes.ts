export const NOTIFICATION_EVENT_TYPES: { value: string; label: string }[] = [
  { value: "CASE_CREATED", label: "Новое обращение" },
  { value: "CASE_MESSAGE", label: "Новое сообщение по обращению" },
  { value: "JUDGE_ASSIGNED", label: "Назначение судьи на обращение" },
  { value: "SECRETARY_ASSIGNED", label: "Назначение секретаря" },
  { value: "COLLEGIAL_JUDGE_ASSIGNED", label: "Добавление судьи в коллегию" },
  { value: "HEARING_SCHEDULED", label: "Назначение судебного заседания" },
  { value: "CASE_STALE", label: "Нет движения по обращению" },
  { value: "DEADLINE_SOON", label: "Истекает срок ответа" },
  { value: "DEADLINE_OVERDUE", label: "Просрочен срок ответа" },
  { value: "PARSER_ERROR", label: "Ошибка парсера" },
  { value: "PARSER_RECOVERED", label: "Восстановление парсера" },
];

export const labelForEventType = (value: string): string =>
  NOTIFICATION_EVENT_TYPES.find((t) => t.value === value)?.label ?? value;
