export const PARTY_ROLES = ["PLAINTIFF", "DEFENDANT", "WITNESS", "PROSECUTOR", "OTHER", "COLLEGIUM", "SECRETARY"] as const;

export const PARTY_ROLE_LABEL: Record<string, string> = {
  PLAINTIFF: "Истец",
  DEFENDANT: "Ответчик",
  WITNESS: "Свидетель",
  PROSECUTOR: "Государственный обвинитель",
  OTHER: "Иной участник судебного разбирательства",
  COLLEGIUM: "Судья коллегии",
  SECRETARY: "Судебный секретарь",
};

export const PARTY_ROLE_GENITIVE: Record<string, string> = {
  PLAINTIFF: "истца",
  DEFENDANT: "ответчика",
  WITNESS: "свидетеля",
  PROSECUTOR: "государственного обвинителя",
  OTHER: "иного участника судебного разбирательства",
  COLLEGIUM: "судьи коллегии",
  SECRETARY: "судебного секретаря",
};
