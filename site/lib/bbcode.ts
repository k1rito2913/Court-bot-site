import { formatWarrantDateTime, warrantKind, warrantTypeLabel } from "./warrants";

export function warrantBbcode(w: {
  number: string;
  type: string;
  subject: string;
  status: string;
  scope?: string | null;
  reason?: string | null;
  issuedBy?: string | null;
  expiresAt?: string | Date | null;
}) {
  const kind = warrantKind(w.type);
  const until = w.expiresAt ? `${formatWarrantDateTime(w.expiresAt)} МСК` : "до исполнения / отзыва";
  return [
    `[CENTER][SIZE=5][B]${kind.name}[/B][/SIZE]`,
    `[B]${w.number}[/B] — ${warrantTypeLabel(w.type)}[/CENTER]`,
    "",
    `[B]Субъект:[/B] ${w.subject || "—"}`,
    w.scope ? `[B]Перечень:[/B] ${w.scope}` : "",
    `[B]Статус:[/B] ${w.status}`,
    `[B]Авторизован:[/B] ${w.issuedBy || "суд"}`,
    `[B]Срок:[/B] ${until}`,
    w.reason ? `[B]Основание:[/B] ${w.reason}` : "",
    "",
    `[I]Закон «О системе ордеров штата Сан-Андреас», ${kind.article}.[/I]`,
  ].filter(Boolean).join("\n");
}

export function documentBbcode(d: {
  title: string;
  documentNumber?: string | null;
  author?: string;
  caseNumber?: string;
}) {
  return [
    `[CENTER][SIZE=5][B]${d.title}[/B][/SIZE]`,
    d.documentNumber ? `[B]${d.documentNumber}[/B]` : "",
    d.caseNumber ? `Дело ${d.caseNumber}` : "",
    "[/CENTER]",
    d.author ? `[B]Судья:[/B] ${d.author}` : "",
  ].filter(Boolean).join("\n");
}
