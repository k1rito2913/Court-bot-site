import { COURT_TIMEZONE } from "@/lib/timezone";
export const WARRANT_BODIES = [
  { id: "SC", label: "Верховный суд", short: "SC" },
  { id: "FC", label: "Федеральный суд", short: "FC" },
  { id: "AC", label: "Апелляционный суд", short: "AC" },
  { id: "CC", label: "Кассационный суд", short: "CC" },
] as const;

export type CourtBodyId = (typeof WARRANT_BODIES)[number]["id"];
export const COURT_BODY_IDS = WARRANT_BODIES.map((item) => item.id) as [CourtBodyId, ...CourtBodyId[]];

export const COURT_BODY_STYLE: Record<CourtBodyId, "SUPREME" | "FEDERAL_DECISION" | "APPEAL_DECISION" | "CASSATION_DECISION"> = {
  SC: "SUPREME",
  FC: "FEDERAL_DECISION",
  AC: "APPEAL_DECISION",
  CC: "CASSATION_DECISION",
};

export function courtBodyFromTitle(title?: string | null): CourtBodyId | null {
  const found = /(?<![A-Za-z])(FC|SC|AC|CC)\s*[-–]?\s*№?\s*\d+/i.exec(title || "");
  return found ? (found[1].toUpperCase() as CourtBodyId) : null;
}

// Суд на бланке.
export function resolveCourtBody(role: string | null | undefined, chosen?: string | null, caseTitle?: string | null): CourtBodyId {
  if (role === "FEDERAL_JUDGE") return "FC";
  const picked = COURT_BODY_IDS.find((id) => id === chosen);
  if (picked) return picked;
  const fromCase = courtBodyFromTitle(caseTitle);
  if (fromCase) return fromCase;
  return COURT_BODY_IDS.find((id) => id === warrantBodyFromRole(role)) ?? "SC";
}

export const SELECTABLE_COURT_BODIES = WARRANT_BODIES.filter((item) => item.id !== "CC");

export function defaultCourtBody(role: string | null | undefined, caseTitle?: string | null): CourtBodyId {
  const resolved = resolveCourtBody(role, null, caseTitle);
  if (SELECTABLE_COURT_BODIES.some((item) => item.id === resolved)) return resolved;
  return role === "FEDERAL_JUDGE" ? "FC" : "SC";
}

export type WarrantTypeId = "AR" | "AC" | "SA" | "DT" | "AS" | "AI" | "AA" | "RI";

export type WarrantKind = {
  id: WarrantTypeId;
  code: WarrantTypeId;
  name: string;
  label: string;
  article: string;
  summary: string;
  mandate: string;
  executors: string;
  authorizers: string;
  needsLocation: boolean;
  needsRadius: boolean;
  needsScope: boolean;
  defaultHours: number | null;
  note?: string;
};

export const WARRANT_TYPES: WarrantKind[] = [
  {
    id: "AR",
    code: "AR",
    name: "Access to Raid",
    label: "AR — Access to Raid",
    article: "ст. 6 ч. 1",
    summary: "Рейд: оцепление территории, задержание и обыск лиц и объектов, выемка запрещённых предметов.",
    mandate: "Провести рейдовое мероприятие, в том числе оцепить указанную территорию, задержать и обыскать лиц и объекты на территории рейда и в близлежащей местности в пределах установленного радиуса, изъять предметы, хранение которых нарушает законодательство штата.",
    executors: "Все силовые органы государственной власти",
    authorizers: "Генеральный прокурор, его заместители, суд",
    needsLocation: true,
    needsRadius: true,
    needsScope: true,
    defaultHours: 24,
  },
  {
    id: "AC",
    code: "AC",
    name: "Access to Cordon",
    label: "AC — Access to Cordon",
    article: "ст. 6 ч. 2",
    summary: "Оцепление государственной или частной территории и производство указанных законных действий.",
    mandate: "Оцепить указанную территорию и произвести на ней законные действия, перечень которых определён правоприменителем в настоящем ордере.",
    executors: "Все силовые органы государственной власти",
    authorizers: "Генеральный прокурор, его заместители, суд",
    needsLocation: true,
    needsRadius: false,
    needsScope: true,
    defaultHours: 24,
  },
  {
    id: "SA",
    code: "SA",
    name: "Search Access",
    label: "SA — Search Access",
    article: "ст. 6 ч. 3",
    summary: "Обыск указанных лиц и/или объектов с выемкой предметов, хранение которых запрещено.",
    mandate: "Осуществить обыск указанных лиц и/или объектов и изъять предметы, хранение которых нарушает действующее законодательство штата.",
    executors: "Все силовые органы государственной власти",
    authorizers: "Генеральный прокурор, его заместители, суд",
    needsLocation: true,
    needsRadius: false,
    needsScope: true,
    defaultHours: null,
  },
  {
    id: "DT",
    code: "DT",
    name: "Detention and Transfer",
    label: "DT — Detention and Transfer",
    article: "ст. 6 ч. 4",
    summary: "Привод лица при неявке по законному вызову уполномоченного органа.",
    mandate: "Осуществить привод указанного лица к месту, названному в ордере. Основание — неявка по вызову уполномоченного органа при наличии законных оснований требовать явки.",
    executors: "Все силовые органы государственной власти",
    authorizers: "Офис Генерального прокурора, суд; Спикер Сената — в отношении сенаторов",
    needsLocation: true,
    needsRadius: false,
    needsScope: false,
    defaultHours: null,
  },
  {
    id: "AS",
    code: "AS",
    name: "Arrest and Search",
    label: "AS — Arrest and Search",
    article: "ст. 6 ч. 5",
    summary: "Задержание с последующим арестом лица либо группы лиц.",
    mandate: "Провести задержание с последующим арестом указанных лиц.",
    executors: "Все силовые органы государственной власти",
    authorizers: "Генеральный прокурор, его заместители, суд",
    needsLocation: false,
    needsRadius: false,
    needsScope: true,
    defaultHours: null,
  },
  {
    id: "AI",
    code: "AI",
    name: "Access to Investigation",
    label: "AI — Access to Investigation",
    article: "ст. 6 ч. 6",
    summary: "Расследование в отношении лица со статусом неприкосновенности без снятия статуса.",
    mandate: "Вести расследование в отношении указанного лица, обладающего статусом неприкосновенности, без снятия такого статуса, согласно закону «О статусе неприкосновенности должностных лиц».",
    executors: "Все правоохранительные органы штата Сан-Андреас",
    authorizers: "Генеральный прокурор и заместители, суд; Сенат / комитет по этике — в отношении сенаторов; специальный прокурор Сената",
    needsLocation: false,
    needsRadius: false,
    needsScope: true,
    defaultHours: null,
    note: "Для отдельных должностных лиц действует особый порядок авторизации по ст. 7.",
  },
  {
    id: "AA",
    code: "AA",
    name: "Administrative Arrest",
    label: "AA — Administrative Arrest",
    article: "ст. 6 ч. 7",
    summary: "Задержание с последующим административным арестом лица либо группы лиц.",
    mandate: "Провести задержание с последующим административным арестом указанных лиц.",
    executors: "Все силовые органы государственной власти",
    authorizers: "Генеральный прокурор, его заместители, суд",
    needsLocation: false,
    needsRadius: false,
    needsScope: true,
    defaultHours: null,
  },
  {
    id: "RI",
    code: "RI",
    name: "Removal of Immunity",
    label: "RI — Removal of Immunity",
    article: "ст. 6 ч. 8",
    summary: "Приостановление неприкосновенности на срок до 24 часов.",
    mandate: "Приостановить действие статуса неприкосновенности указанного лица на срок до 24 часов в связи со злоупотреблением статусом либо попыткой срыва санкционированных публичных мероприятий и/или воспрепятствования заседанию Сената.",
    executors: "Все правоохранительные органы государственной власти",
    authorizers: "Генеральный прокурор и заместители, суд; Спикер Сената — в отношении сенаторов",
    needsLocation: false,
    needsRadius: false,
    needsScope: false,
    defaultHours: 24,
    note: "Не может быть выдан в отношении судей, Губернатора, Директора ФРБ, Шефа полиции, Шерифа округа Блейн, Начальника управления тюрем, Главного врача EMS, Генерала Национальной гвардии.",
  },
];

export const WARRANT_STATUSES: Record<string, string> = {
  ACTIVE: "Действует",
  EXECUTED: "Исполнен",
  EXPIRED: "Срок истёк",
  REVOKED: "Отозван",
  SUSPENDED: "Приостановлен судом",
};

export type WarrantStatus = "ACTIVE" | "EXECUTED" | "EXPIRED" | "REVOKED" | "SUSPENDED";
export const WARRANT_STATUS_IDS = Object.keys(WARRANT_STATUSES) as [WarrantStatus, ...WarrantStatus[]];

// Смены статуса ордера.
const WARRANT_TRANSITIONS: Record<WarrantStatus, readonly WarrantStatus[]> = {
  ACTIVE: ["EXECUTED", "SUSPENDED", "REVOKED"],
  SUSPENDED: ["ACTIVE", "REVOKED"],
  EXECUTED: [],
  EXPIRED: [],
  REVOKED: [],
};

export function canWarrantTransition(from: string, to: string) {
  if (!Object.prototype.hasOwnProperty.call(WARRANT_TRANSITIONS, from)) return false;
  return (WARRANT_TRANSITIONS[from as WarrantStatus] as readonly string[]).includes(to);
}

export const isFinalWarrantStatus = (status: string) =>
  !Object.prototype.hasOwnProperty.call(WARRANT_TRANSITIONS, status) || WARRANT_TRANSITIONS[status as WarrantStatus].length === 0;

export function effectiveWarrantStatus(warrant: { status: string; expiresAt: Date | null }, now = new Date()) {
  return warrant.status === "ACTIVE" && warrant.expiresAt && warrant.expiresAt.getTime() < now.getTime() ? "EXPIRED" : warrant.status;
}

const LEGACY_WARRANT_MAP: Record<string, WarrantTypeId> = {
  ARREST: "AS",
  SEARCH: "SA",
  WIRETAP: "SA",
  FTA: "DT",
  WANTED: "AS",
};

export function normalizeWarrantType(value?: string | null): WarrantTypeId {
  const raw = (value || "AS").toUpperCase();
  if (WARRANT_TYPES.some((item) => item.id === raw)) return raw as WarrantTypeId;
  return LEGACY_WARRANT_MAP[raw] || "AS";
}

export function warrantKind(value?: string | null) {
  const id = normalizeWarrantType(value);
  return WARRANT_TYPES.find((item) => item.id === id) || WARRANT_TYPES[4];
}

export function warrantTypeLabel(value?: string | null) {
  const kind = warrantKind(value);
  return `${kind.code} — ${kind.name}`;
}

export function warrantBodyFromRole(role?: string | null) {
  if (role === "FEDERAL_JUDGE") return "FC";
  if (role === "PROSECUTOR") return "DJ";
  return "SC";
}

const WARRANT_SEAL_IMAGE: Partial<Record<string, string>> = {
  SC: "supreme-seal.png",
  FC: "federal-seal.png",
  AC: "appeal-seal.png",
};

export function warrantSealImage(body?: string | null) {
  return (body && WARRANT_SEAL_IMAGE[body]) || "supreme-seal.png";
}

export function warrantBodyLabel(id?: string | null) {
  return WARRANT_BODIES.find((item) => item.id === id)?.label || "ВЕРХОВНЫЙ СУД";
}

export function defaultWarrantExpiry(type?: string | null) {
  const hours = warrantKind(type).defaultHours;
  if (!hours) return null;
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

// Номер ордера.
export const WARRANT_NUMBER_MAX = 40;
const WARRANT_NUMBER_RE = /^[\p{L}\p{N}][\p{L}\p{N} .\-/#№]*$/u;

export function normalizeWarrantNumber(value: string) {
  return value.replace(/\s+/g, " ").trim().toUpperCase();
}

export function warrantNumberError(value: string): string | null {
  const number = normalizeWarrantNumber(value);
  if (!number) return "Укажите номер ордера";
  if (number.length > WARRANT_NUMBER_MAX) return `Номер ордера — не длиннее ${WARRANT_NUMBER_MAX} символов`;
  if (!WARRANT_NUMBER_RE.test(number)) return "Номер ордера: буквы, цифры, пробел и знаки - . / # №";
  return null;
}

export function formatWarrantDateTime(value?: string | Date | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: COURT_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}
