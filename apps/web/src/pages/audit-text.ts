// Текст записи аудита: что сделано, ссылка на объект и профиль затронутого пользователя.
export interface AuditUser {
  username: string;
  globalName?: string | null;
  discordUserId: string;
  avatarUrl?: string | null;
  isLocalOnly?: boolean | null;
}

export type AuditPart = string | { kind: "link"; label: string; href: string } | { kind: "user"; user: AuditUser };

export interface AuditTextItem {
  action: string;
  entity: string;
  entityId: string | null;
  summary: string | null;
  after?: Record<string, unknown> | null;
  subject?: AuditUser | null;
}

export interface AuditLinks {
  serverId: string | null;
  siteUrl: string | null;
}

interface ObjectRule {
  lead: string;
  tail?: string;
  pick?: RegExp;
  rest?: (text: string) => string;
}

const QUOTED = /«([^»]+)»/;
const STAFF_PLACE = " для состава в рабочем пространстве";

const OBJECT_RULES: Record<string, ObjectRule> = {
  FORM_CREATED: { lead: "Создаёт форму" },
  FORM_UPDATED: { lead: "Изменяет форму" },
  FORM_FIELDS_UPDATED: { lead: "Изменяет вопросы формы" },
  FORM_DELETED: { lead: "Удаляет форму" },
  TEMPLATE_CREATED: { lead: "Создаёт шаблон" },
  TEMPLATE_UPDATED: { lead: "Изменяет шаблон" },
  TEMPLATE_DELETED: { lead: "Удаляет шаблон" },
  SITE_TEMPLATE_CREATED: { lead: "Создаёт шаблон" },
  SITE_TEMPLATE_UPDATED: { lead: "Изменяет шаблон" },
  SITE_TEMPLATE_DELETED: { lead: "Удаляет шаблон" },
  POSITION_CREATED: { lead: "Создаёт должность", tail: STAFF_PLACE },
  POSITION_UPDATED: { lead: "Изменяет должность" },
  POSITION_DELETED: { lead: "Удаляет должность", tail: STAFF_PLACE },
  STATUS_CREATED: { lead: "Создаёт статус" },
  STATUS_UPDATED: { lead: "Переименовывает статус", rest: (text) => text.replace(" переименован", "") },
  STATUS_DELETED: { lead: "Удаляет статус" },
  CASE_CREATED: { lead: "Создаёт обращение" },
  CASE_UPDATED: { lead: "Изменяет обращение" },
  CASE_DELETED: { lead: "Удаляет обращение" },
  REPORT_PUBLISHED: { lead: "Публикует отчёт" },
  REPORT_UPDATED: { lead: "Изменяет отчёт" },
  REPORT_DELETED: { lead: "Удаляет отчёт" },
  SITE_DOCUMENT_CREATED: { lead: "Создаёт документ" },
  SITE_DOCUMENT_UPDATED: { lead: "Изменяет документ" },
  SITE_DOCUMENT_VOIDED: { lead: "Аннулирует документ" },
  SITE_DOCUMENT_DELETED: { lead: "Удаляет документ" },
  SITE_WARRANT_ISSUED: { lead: "Выдаёт ордер", pick: /^Выдан ордер (.+?)(?: \(сайт\))?$/ },
  SITE_WARRANT_UPDATED: { lead: "Изменяет ордер", pick: /^Ордер (\S+):/ },
  SITE_WARRANT_DELETED: { lead: "Удаляет ордер", pick: /^Удалён ордер: (.+)$/ },
  SITE_PERSON_CREATED: { lead: "Создаёт карточку досье", pick: /^Заведена карточка досье: (.+)$/ },
  SITE_PERSON_UPDATED: { lead: "Изменяет карточку досье", pick: /^Изменена карточка досье: (.+)$/ },
  SITE_PERSON_DELETED: { lead: "Удаляет карточку досье", pick: /: (.+)$/ },
};

// Куда ведёт объект. Удалённый объект открывает свой раздел.
export function objectHref(item: AuditTextItem, links: AuditLinks): string | null {
  const id = item.entityId ? encodeURIComponent(item.entityId) : null;
  const gone = /(_DELETED|_REMOVED|\.delete)$/.test(item.action) || !id;
  const panel = (path: string) => (links.serverId ? `/s/${links.serverId}${path}` : null);
  const site = (path: string) => (links.siteUrl ? `${links.siteUrl.replace(/\/+$/, "")}${path}` : null);

  switch (item.entity) {
    case "form":
      return panel(gone ? "/forms" : `/forms/${id}`);
    case "case":
      return panel(item.action === "CASE_DELETED" || !id ? "/cases" : `/cases/${id}`);
    case "template":
      if (item.action.startsWith("SITE_")) return site(gone ? "/docflow" : `/docflow/template/${id}`);
      return panel(gone ? "/templates" : `/docflow/${id}`);
    case "position":
    case "member":
      return panel("/staff");
    case "status":
      return panel("/settings");
    case "stats_report":
      return panel("/stats");
    case "docflow":
      return panel("/docflow");
    case "document":
      return site(gone ? "/registry" : `/docflow/act/${id}`);
    case "warrant":
      return site(gone ? "/warrants" : `/warrants/${id}`);
    case "person":
      return site("/people");
    default:
      return null;
  }
}

function personSentence(item: AuditTextItem): AuditPart[] | null {
  const user = item.subject;
  if (!user) return null;
  const who: AuditPart = { kind: "user", user };
  const text = item.summary ?? "";
  const colon = text.indexOf(": ");
  const details = colon >= 0 ? text.slice(colon) : "";

  switch (item.action) {
    case "PERMISSION_GRANTED": {
      const role = item.after?.role ?? (text.startsWith("Выдан доступ «Лидер»") ? "LEADER" : null);
      if (role === "LEADER") return ["Выдан лидерский доступ ", who];
      const rights = /права: (.+?)(?: \(было|$)/.exec(text)?.[1];
      return ["Добавляет заместителя ", who, ...(rights ? [` с правами: ${rights}`] : [])];
    }
    case "PERMISSION_UPDATED":
      return ["Изменяет права заместителя ", who, details];
    case "PERMISSION_REVOKED": {
      if (text.startsWith("Лидер сменён")) return ["Снимает лидера ", who];
      const role = QUOTED.exec(text)?.[1];
      return [`Забирает доступ${role ? ` «${role}»` : ""} у `, who];
    }
    case "MEMBER_ADDED":
      return ["Добавляет в состав ", who, /\)(, снят с должности.+)$/.exec(text)?.[1] ?? ""];
    case "MEMBER_UPDATED":
      return ["Изменяет данные сотрудника ", who, details];
    case "MEMBER_REMOVED":
      return ["Выводит из состава ", who];
    case "MEMBER_POSITION_REMOVED":
      return ["Снимает с должности ", who];
    case "MEMBER_DELETED":
      return ["Удаляет из состава ", who];
    case "MEMBER_RESTORED":
      return ["Возвращает в состав ", who];
    case "MEMBER_STATUS_CHANGED":
      return ["Меняет статус сотрудника ", who, details];
    case "MEMBER_HONORABLE_GRANTED":
      return ["Присваивает статус «Достопочтенный» ", who];
    case "MEMBER_HONORABLE_REVOKED":
      return ["Снимает статус «Достопочтенный» у ", who];
    case "MEMBER_SIGNATURE_UPLOADED":
      return ["Загружает подпись ", who];
    case "MEMBER_SIGNATURE_REMOVED":
      return ["Убирает подпись ", who];
    default:
      return null;
  }
}

const objectPart = (label: string, href: string | null): AuditPart => (href ? { kind: "link", label, href } : label);

export function auditSentence(item: AuditTextItem, links: AuditLinks): AuditPart[] {
  const person = personSentence(item);
  if (person) return person.filter((part) => part !== "");

  const text = item.summary?.trim() ?? "";
  const href = objectHref(item, links);
  const rule = OBJECT_RULES[item.action];
  const match = (rule?.pick ?? QUOTED).exec(text);

  if (match?.[1]) {
    const start = match.index + match[0].indexOf(match[1]);
    const end = start + match[1].length + (rule?.pick ? 0 : 1);
    if (rule) {
      const rest = (rule.rest ?? ((value: string) => value))(text.slice(end)).replace(/ \(сайт\)$/, "");
      return [`${rule.lead} `, objectPart(match[1], href), ...(rest ? [rest] : []), ...(rule.tail ? [rule.tail] : [])];
    }
    if (href) return [text.slice(0, start - 1), objectPart(`«${match[1]}»`, href), text.slice(end)].filter((part) => part !== "");
  }
  return [text];
}
