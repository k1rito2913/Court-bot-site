export const IMMUNE_OFFICES = [
  { id: "JUDGE", label: "Судья", riForbidden: true },
  { id: "CHIEF_JUSTICE", label: "Председатель Верховного суда", riForbidden: true },
  { id: "DEPUTY_CHIEF", label: "Заместитель Председателя Верховного суда", riForbidden: true },
  { id: "GOVERNOR", label: "Губернатор", riForbidden: true },
  { id: "LT_GOVERNOR", label: "Вице-губернатор", riForbidden: false },
  { id: "AG", label: "Генеральный прокурор", riForbidden: false },
  { id: "SENATE_SPEAKER", label: "Спикер Сената", riForbidden: false },
  { id: "SENATOR", label: "Сенатор", riForbidden: false },
  { id: "FIB_DIRECTOR", label: "Директор ФРБ", riForbidden: true },
  { id: "PD_CHIEF", label: "Шеф Полицейского департамента", riForbidden: true },
  { id: "BLAINE_SHERIFF", label: "Шериф округа Блейн", riForbidden: true },
  { id: "PRISONS_CHIEF", label: "Начальник управления тюрем", riForbidden: true },
  { id: "EMS_CHIEF", label: "Главный врач EMS", riForbidden: true },
  { id: "NG_GENERAL", label: "Генерал Национальной гвардии", riForbidden: true },
] as const;

const SUPREME = new Set(["ADMIN", "CHIEF_JUDGE", "SUPREME_JUDGE", "HONORABLE", "JUDGE"]);
const AG = new Set(["PROSECUTOR"]);

function issuerKind(role?: string | null) {
  if (role === "ADMIN") return "SUPREME";
  if (role === "FEDERAL_JUDGE") return "FEDERAL";
  if (AG.has(role || "")) return "AG";
  if (SUPREME.has(role || "")) return "SUPREME";
  return "OTHER";
}

export function officeLabel(id?: string | null) {
  return IMMUNE_OFFICES.find((item) => item.id === id)?.label || "";
}

export function riForbidden(office?: string | null) {
  return Boolean(IMMUNE_OFFICES.find((item) => item.id === office)?.riForbidden);
}

export function canAuthorizeSpecialWarrant(type: string, office: string | null | undefined, role?: string | null) {
  if (!office) return { ok: true };
  const kind = issuerKind(role);
  if (type === "RI" && riForbidden(office)) {
    return { ok: false, error: `Ордер RI нельзя авторизовать в отношении: ${officeLabel(office)} (ст. 6 ч. 8).` };
  }
  if (type !== "AI" && type !== "AS") return { ok: true };
  if (role === "ADMIN") return { ok: true };

  if (type === "AI") {
    const map: Record<string, string[]> = {
      AG: ["SUPREME"],
      JUDGE: ["AG", "SUPREME"],
      GOVERNOR: ["AG", "SUPREME"],
      LT_GOVERNOR: ["AG", "SUPREME"],
      CHIEF_JUSTICE: ["AG"],
      DEPUTY_CHIEF: ["AG"],
      SENATE_SPEAKER: ["AG", "SUPREME"],
    };
    const needed = map[office];
    if (needed && !needed.includes(kind)) {
      return { ok: false, error: `AI в отношении «${officeLabel(office)}» по ст. 7 может авторизовать только ${needed.join(" / ")}.` };
    }
  }

  if (type === "AS") {
    const map: Record<string, string[]> = {
      AG: ["SUPREME"],
      CHIEF_JUSTICE: [],
      DEPUTY_CHIEF: [],
      LT_GOVERNOR: ["AG", "SUPREME"],
      JUDGE: ["SUPREME"],
      SENATE_SPEAKER: ["AG", "SUPREME"],
      GOVERNOR: ["SUPREME"],
      PD_CHIEF: ["SUPREME"],
      BLAINE_SHERIFF: ["SUPREME"],
      FIB_DIRECTOR: ["SUPREME"],
      NG_GENERAL: ["SUPREME"],
      PRISONS_CHIEF: ["SUPREME"],
      EMS_CHIEF: ["SUPREME"],
    };
    const needed = map[office];
    if (needed && !needed.includes(kind)) {
      return {
        ok: false,
        error: needed.length
          ? `AS в отношении «${officeLabel(office)}» по ст. 7 авторизует только ${needed.join(" / ")}.`
          : `AS в отношении «${officeLabel(office)}» выдаёт только Губернатор / Вице-губернатор (вне суда).`,
      };
    }
  }

  return { ok: true };
}
