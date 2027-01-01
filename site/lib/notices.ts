import { type DocContent, makeId } from "@/lib/doc-content";
import { PARTY_ROLE_GENITIVE } from "@/lib/party-roles";

export type NoticeParty = { id: string; name: string; passport: string; role: string };
export type NoticeSource = {
  caseTitle: string;
  hearingAt?: string | null;
  hearingPlace?: string | null;
  hearingPlaceLabel?: string | null;
  hearingPlaceGenitive?: string | null;
  timezone: string;
  presiding: { name: string; position: string; signatureImage?: string | null } | null;
};

const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

function zoned(value: string | null | undefined, timeZone: string) {
  if (!value) return null;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  return { day: String(Number(get("day"))), month: MONTHS[Number(get("month")) - 1] || "", year: get("year"), time: `${get("hour")}:${get("minute")}`, iso: `${get("year")}-${get("month")}-${get("day")}` };
}

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const placeIn = (source: { hearingPlaceGenitive?: string | null; hearingPlaceLabel?: string | null }) => {
  const name = source.hearingPlaceGenitive || source.hearingPlaceLabel;
  return name ? `в зале судебных заседаний ${name.replace(/^Зал(?:ы)?\s+/i, "зале ")}` : "в зале судебных заседаний, указанном судом";
};

function caseRef(caseTitle: string) {
  const found = /(?<![A-Za-z])(FC|SC|AC|CC)\s*[-–]?\s*№?\s*(\d+)/i.exec(caseTitle);
  if (found) return { plain: `${found[1].toUpperCase()}${found[2]}`, dashed: `${found[1].toUpperCase()}-${found[2]}` };
  const after = /№\s*([^\s()]+)/.exec(caseTitle);
  const value = after ? after[1] : caseTitle.trim();
  return { plain: value, dashed: value };
}

export function summonsNumber(caseTitle: string, partyName: string) {
  const initials = partyName
    .split(/[\s_]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => `${word[0].toUpperCase()}.`)
    .join("");
  const base = caseRef(caseTitle).dashed;
  return initials ? `${base}-${initials}` : base;
}

// Повестка.
export function summonsContent(source: NoticeSource, party: NoticeParty): DocContent {
  const when = zoned(source.hearingAt, source.timezone);
  const judge = source.presiding;
  const passport = party.passport ? ` (н.п. ${escape(party.passport)})` : "";
  const body =
    `<p>Я, <b>${escape(judge?.name || "Имя Фамилия")}</b>, ${escape(judge?.position || "должность")}, действуя в соответствии с Конституцией и другими нормативно-правовыми актами штата San Andreas, ` +
    `настоящим извещаю <b>${escape(party.name)}</b>${passport}, о необходимости явки на судебное заседание в качестве ${PARTY_ROLE_GENITIVE[party.role] || "участника судебного разбирательства"}.</p>` +
    `<p>Судебное заседание по делу ${escape(source.caseTitle)} назначено на ${when ? `${when.day} ${when.month} ${when.year} года, в ${when.time} по местному времени` : "дату и время, определённые судом"}, ` +
    `${placeIn(source)}.</p>` +
    `<p>Неявка может повлечь за собой применение мер принудительного исполнения.</p>`;
  return {
    title: "Повестка\nо вызове в судебное заседание",
    documentCode: summonsNumber(source.caseTitle, party.name),
    caseNumber: source.caseTitle,
    date: when?.iso || new Date().toISOString().slice(0, 10),
    sections: [{ id: makeId(), title: "", html: body }],
    signers: judge ? [{ name: judge.name, position: judge.position, signatureImage: judge.signatureImage ?? null }] : [],
  };
}

// Уведомление о принятии обращения.
export function proceedingsContent(source: NoticeSource, parties: NoticeParty[]): DocContent {
  const when = zoned(source.hearingAt, source.timezone);
  const judge = source.presiding;
  const list = parties.length
    ? `<p>Участники судебного разбирательства:</p><ul>${parties
        .map((p) => `<li>${escape(p.name)}${p.passport ? ` (н.п. ${escape(p.passport)})` : ""} — ${PARTY_ROLE_GENITIVE[p.role] ? (PARTY_ROLE_GENITIVE[p.role] as string) : "участник"}</li>`)
        .join("")}</ul>`
    : "";
  const body =
    `<p>Я, <b>${escape(judge?.name || "Имя Фамилия")}</b>, ${escape(judge?.position || "должность")}, действуя в соответствии с Конституцией и другими нормативно-правовыми актами штата San Andreas, ` +
    `настоящим извещаю о принятии обращения ${escape(source.caseTitle)} к производству и назначении судопроизводства по делу.</p>` +
    `<p>Судебное заседание назначено на ${when ? `${when.day} ${when.month} ${when.year} года, в ${when.time} по местному времени` : "дату и время, определённые судом"}, ${placeIn(source)}.</p>` +
    list +
    `<p>Явка участников судебного разбирательства обязательна. Неявка может повлечь за собой применение мер принудительного исполнения.</p>`;
  return {
    title: "Уведомление\nо назначении судопроизводства",
    documentCode: "",
    caseNumber: source.caseTitle,
    date: when?.iso || new Date().toISOString().slice(0, 10),
    sections: [{ id: makeId(), title: "", html: body }],
    signers: judge ? [{ name: judge.name, position: judge.position, signatureImage: judge.signatureImage ?? null }] : [],
  };
}
