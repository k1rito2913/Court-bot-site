import { setDemoHandler } from "../../api/client";
import type { LookupResult } from "../../components/DiscordPicker";
import type { RosterMember } from "../../components/doc/sheet";
import type { AuditItem } from "../Audit";
import type { PermissionRow } from "../Settings";
import type { CalendarResponse, Hearing } from "../calendar/model";

export const DEMO_SERVER = "demo";

const at = (daysFromToday: number, hour = 12, minute = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
};

export const DEMO_USERS: LookupResult[] = [
  { discordUserId: "300000000000000001", username: "ivan.petrov", globalName: "Иван Петров", nickname: "Судья Петров", avatarUrl: null, inStaff: true },
  { discordUserId: "300000000000000002", username: "anna.smirnova", globalName: "Анна Смирнова", avatarUrl: null, inStaff: false },
  { discordUserId: "300000000000000003", username: "petr.ivanov", globalName: "Пётр Иванов", avatarUrl: null, inStaff: false },
  { discordUserId: "300000000000000004", username: "olga.sokolova", globalName: null, avatarUrl: null, inStaff: false },
];

export const DEMO_ROSTER: RosterMember[] = [
  { id: "m1", name: "Иван Петров", position: "Судья Верховного суда" },
  { id: "m2", name: "Анна Смирнова", position: "Секретарь" },
  { id: "m3", name: "Пётр Иванов", position: "Федеральный судья" },
];

export const DEMO_PEOPLE: PermissionRow[] = [
  {
    userId: "u1",
    discordUserId: "300000000000000001",
    username: "ivan.petrov",
    globalName: "Иван Петров",
    avatarUrl: null,
    role: "LEADER",
    scopes: [],
    permissions: [],
    manageable: true,
  },
  {
    userId: "u2",
    discordUserId: "300000000000000002",
    username: "anna.smirnova",
    globalName: "Анна Смирнова",
    avatarUrl: null,
    role: "DEPUTY_LEADER",
    scopes: [],
    permissions: ["economy", "audit"],
    manageable: true,
  },
];

export const DEMO_CHANNELS = [
  { id: "400000000000000001", name: "обращения", category: "Суд" },
  { id: "400000000000000002", name: "решения", category: "Суд" },
  { id: "400000000000000003", name: "заседания", category: "Суд", isForum: true },
];

export const DEMO_ROLES = [
  { id: "500000000000000001", name: "ПВС", color: "F87171" },
  { id: "500000000000000002", name: "ЗПВС", color: "FB923C" },
  { id: "500000000000000003", name: "Охрана зала", color: "329551" },
];

export const DEMO_AUDIT: AuditItem[] = [
  {
    id: "a1",
    action: "CASE_CREATED",
    entity: "case",
    entityId: "c1",
    summary: "Обращение «Иск о взыскании компенсации» создано",
    actorRole: "LEADER",
    origin: "panel",
    createdAt: at(0, 10, 15),
    editedAt: null,
    actor: { username: "ivan.petrov", globalName: "Иван Петров", discordUserId: "300000000000000001" },
    restore: null,
  },
  {
    id: "a2",
    action: "STATUS_UPDATED",
    entity: "status",
    entityId: "s1",
    summary: "Статус «На рассмотрении»: цвет",
    actorRole: "DEPUTY_LEADER",
    origin: "panel",
    createdAt: at(0, 11, 40),
    editedAt: null,
    actor: { username: "anna.smirnova", globalName: "Анна Смирнова", discordUserId: "300000000000000002" },
    restore: null,
  },
  {
    id: "a3",
    action: "MEMBER_DELETED",
    entity: "member",
    entityId: "m9",
    summary: "Пётр Иванов удалён из состава",
    actorRole: "LEADER",
    origin: "bot",
    createdAt: at(0, 12, 5),
    editedAt: null,
    actor: { username: "ivan.petrov", globalName: "Иван Петров", discordUserId: "300000000000000001" },
    restore: { available: true, reason: null, scope: null, restored: null, revertOf: null },
  },
];

export const DEMO_HEARINGS: Hearing[] = [
  {
    id: "h1",
    caseTitle: "Иск о взыскании компенсации",
    caseUrl: "https://forum.example.com/threads/1",
    caseNumber: "№ 12",
    court: "Верховный суд",
    courtId: "court-1",
    hearingAt: at(1, 15),
    place: "Капитолий города Лос-Сантос",
    judge: "Иван Петров",
    status: "scheduled",
    caseStatus: { id: "s1", name: "На рассмотрении", color: "FB923C", isTerminal: false },
    hearingIsOpen: true,
    participants: [
      { name: "Пётр Иванов", side: "Истец" },
      { name: "Ольга Соколова", side: "Ответчик" },
    ],
  },
  {
    id: "h2",
    caseTitle: "Жалоба на решение",
    caseUrl: "https://forum.example.com/threads/2",
    caseNumber: "№ 13",
    court: "Федеральный суд",
    courtId: "court-2",
    hearingAt: at(3, 18, 30),
    place: null,
    judge: "Анна Смирнова",
    status: "postponed",
    caseStatus: null,
    hearingIsOpen: false,
    participants: [],
  },
];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const PASS_THROUGH = [/^\/api\/auth\/me$/, /^\/api\/app\/settings$/];

setDemoHandler((method, path) => {
  const [route, query = ""] = path.split("?");
  if (method === "GET" && PASS_THROUGH.some((pattern) => pattern.test(route!))) return null;

  if (method !== "GET") return json({ ok: true });

  if (route === `/api/servers/${DEMO_SERVER}/discord/candidates`) return json(DEMO_USERS);
  if (route === `/api/servers/${DEMO_SERVER}/discord/lookup`) {
    const needle = new URLSearchParams(query).get("q")?.toLowerCase() ?? "";
    return json(DEMO_USERS.filter((u) => u.discordUserId.includes(needle) || u.username.includes(needle)));
  }
  if (route === "/api/public/calendar") return json({ generatedAt: new Date().toISOString(), items: DEMO_HEARINGS } satisfies CalendarResponse);

  return json({ error: "DEMO", message: "В UI-ките этих данных нет" }, 404);
});
