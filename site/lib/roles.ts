export const ROLE_LABELS: Record<string, string> = {
  ADMIN: "Администратор",
  CHIEF_JUDGE: "Председатель суда",
  SUPREME_JUDGE: "Верховный судья",
  FEDERAL_JUDGE: "Федеральный судья",
  HONORABLE: "Достопочтенный",
  JUDGE: "Судья",
  CLERK: "Секретарь",
  PROSECUTOR: "Прокурор",
  ATTORNEY: "Адвокат",
  POLICE: "Полиция",
  GUEST: "Нет доступа",
};

export const HONORABLE_SEAL_IMAGE = "honorable-seal.svg";

export function roleLabel(role?: string | null) {
  if (!role) return "Сотрудник";
  return ROLE_LABELS[role] || role;
}

export function isHonorableRole(role?: string | null) {
  return role === "HONORABLE";
}

export function isHonorableUser(user?: { role?: string | null; honorable?: boolean | null } | null) {
  if (!user) return false;
  return Boolean(user.honorable) || isHonorableRole(user.role);
}

export function honorableSealSrc(user?: { honorableSeal?: string | null } | null) {
  return user?.honorableSeal || `/assets/${HONORABLE_SEAL_IMAGE}`;
}
