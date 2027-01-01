import type { Cents } from "../ports";

const MAX_AMOUNT_CENTS = 99_999_999_999_99;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };

// Сумма из строки.
export function parseMoney(raw: string): ParseResult<Cents> {
  const cleaned = (raw ?? "").replace(/[\s$₽]/g, "");
  if (!cleaned) return { ok: false, reason: "Сумма не указана" };
  if (!/^[\d.,]+$/.test(cleaned)) return { ok: false, reason: "Сумма содержит посторонние символы" };

  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");
  const separator = Math.max(lastComma, lastDot);

  let whole = cleaned;
  let fraction = "";

  if (separator !== -1) {
    const tail = cleaned.slice(separator + 1);
    if (tail.length === 1 || tail.length === 2) {
      whole = cleaned.slice(0, separator);
      fraction = tail.padEnd(2, "0");
    }
  }

  const digits = whole.replace(/[.,]/g, "");
  if (!/^\d+$/.test(digits)) return { ok: false, reason: "Сумма записана неверно" };

  const cents = Number(digits) * 100 + Number(fraction || "0");

  if (!Number.isSafeInteger(cents)) return { ok: false, reason: "Сумма слишком велика" };
  if (cents <= 0) return { ok: false, reason: "Сумма должна быть больше нуля" };
  if (cents > MAX_AMOUNT_CENTS) return { ok: false, reason: "Сумма слишком велика" };

  return { ok: true, value: cents };
}

export function requireText(raw: string, field: string, max = 200): ParseResult<string> {
  const value = (raw ?? "").trim();
  if (!value) return { ok: false, reason: `Поле «${field}» не заполнено` };
  if (value.length > max) return { ok: false, reason: `Поле «${field}» слишком длинное` };
  return { ok: true, value };
}

export function optionalText(raw: string | null | undefined, max = 200): string | null {
  const value = (raw ?? "").trim();
  return value && value.length <= max ? value : null;
}

export interface RehabilitationSubmission {
  employeeNickname: string;
  subjectNickname: string;
  subjectPassport: string | null;
  documentUrl: string;
  amount: Cents;
}

export function parseRehabilitation(
  fields: {
    subjectNickname: string;
    subjectPassport?: string;
    amount: string;
    documentUrl: string;
  },
  employeeNickname: string,
): ParseResult<RehabilitationSubmission> {
  const employee = requireText(employeeNickname, "Судья", 100);
  if (!employee.ok) return employee;

  const subject = requireText(fields.subjectNickname, "Nickname реабилитированного", 100);
  if (!subject.ok) return subject;

  const amount = parseMoney(fields.amount);
  if (!amount.ok) return amount;

  const link = requireLink(fields.documentUrl, "Ссылка на заявление");
  if (!link.ok) return link;

  return {
    ok: true,
    value: {
      employeeNickname: employee.value,
      subjectNickname: subject.value,
      subjectPassport: optionalText(fields.subjectPassport, 50),
      documentUrl: link.value,
      amount: amount.value,
    },
  };
}

export function requireLink(raw: string, field: string): ParseResult<string> {
  const value = (raw ?? "").trim();
  if (!value) return { ok: false, reason: `Поле «${field}» не заполнено` };
  if (value.length > 300) return { ok: false, reason: `Поле «${field}» слишком длинное` };

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { ok: false, reason: `Поле «${field}» должно быть ссылкой http или https` };
    }
    return { ok: true, value };
  } catch {
    return { ok: false, reason: `Поле «${field}» должно быть ссылкой` };
  }
}

export interface ParoleSubmission {
  employeeNickname: string;
  subjectNickname: string;
  subjectPassport: string | null;
  articles: string;
  amount: Cents;
  documentUrl: string;
}

export function parseParole(
  fields: {
    subjectNickname: string;
    subjectPassport?: string;
    articles: string;
    amount: string;
    documentUrl: string;
  },
  employeeNickname: string,
): ParseResult<ParoleSubmission> {
  const employee = requireText(employeeNickname, "Судья", 100);
  if (!employee.ok) return employee;

  const subject = requireText(fields.subjectNickname, "Nickname игрока", 100);
  if (!subject.ok) return subject;

  const articles = requireText(fields.articles, "Статьи", 500);
  if (!articles.ok) return articles;

  const amount = parseMoney(fields.amount);
  if (!amount.ok) return amount;

  const link = requireLink(fields.documentUrl, "Ссылка на заявление");
  if (!link.ok) return link;

  return {
    ok: true,
    value: {
      employeeNickname: employee.value,
      subjectNickname: subject.value,
      subjectPassport: optionalText(fields.subjectPassport, 50),
      articles: articles.value,
      amount: amount.value,
      documentUrl: link.value,
    },
  };
}
