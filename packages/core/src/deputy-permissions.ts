// Галочки заместителя.
export const DEPUTY_PERMISSIONS = ["workspace", "docflow", "economy", "audit", "management"] as const;
export type DeputyPermission = (typeof DEPUTY_PERMISSIONS)[number];

export const DEPUTY_PERMISSION_LABELS: Record<DeputyPermission, { label: string; hint: string }> = {
  workspace: {
    label: "Рабочее пространство",
    hint: "Обращения, состав, статусы, парсер, настройки сервера, подтверждение решений, публикация отчётов",
  },
  docflow: {
    label: "Документооборот",
    hint: "Любые изменения схемы документооборота и шаблонов актов — в панели и на сайте",
  },
  economy: {
    label: "Экономика",
    hint: "Просмотр экономики, её настройки, списки на премии и отметка о выдаче",
  },
  audit: {
    label: "Аудит",
    hint: "Журнал действий, восстановление удалённого и объектов Discord",
  },
  management: {
    label: "Управление",
    hint: "Добавление, изменение прав и снятие других заместителей — не больше своих прав",
  },
};

export const DEFAULT_DEPUTY_PERMISSIONS: DeputyPermission[] = [...DEPUTY_PERMISSIONS];

export const LEGACY_DEPUTY_PERMISSIONS: DeputyPermission[] = ["workspace", "docflow", "economy", "audit"];

const PREFIX = "deputy:";
const MARK = "deputy:set";

const isPermission = (value: string): value is DeputyPermission => (DEPUTY_PERMISSIONS as readonly string[]).includes(value);

export function deputyPermissionsOf(stored: unknown): DeputyPermission[] {
  const list = Array.isArray(stored) ? stored.filter((v): v is string => typeof v === "string") : [];
  if (!list.includes(MARK)) return [...LEGACY_DEPUTY_PERMISSIONS];
  const picked = new Set(list.filter((v) => v.startsWith(PREFIX) && v !== MARK).map((v) => v.slice(PREFIX.length)).filter(isPermission));
  return DEPUTY_PERMISSIONS.filter((p) => picked.has(p));
}

export function storeDeputyPermissions(permissions: readonly string[], stored: unknown = []): string[] {
  const keep = (Array.isArray(stored) ? stored : []).filter((v): v is string => typeof v === "string" && !v.startsWith(PREFIX));
  const picked = DEPUTY_PERMISSIONS.filter((p) => permissions.includes(p));
  return [...keep, MARK, ...picked.map((p) => `${PREFIX}${p}`)];
}

export function plainExtraScopes(stored: unknown): string[] {
  return (Array.isArray(stored) ? stored : []).filter((v): v is string => typeof v === "string" && !v.startsWith(PREFIX));
}

export function normalizeDeputyPermissions(input: readonly string[]): DeputyPermission[] {
  return DEPUTY_PERMISSIONS.filter((p) => input.includes(p));
}
