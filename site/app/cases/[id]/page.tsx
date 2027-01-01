"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import DiscordUserPicker, { type DiscordUser } from "@/components/DiscordUserPicker";
import NoticeExporter, { type NoticeJob } from "@/components/doc/NoticeExporter";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { DatePicker } from "@court/ui";
import { AsyncState, ErrorState, Loading } from "@/components/ui/States";
import { useToast } from "@/components/ui/Toast";
import { useViewer } from "@/components/ViewerProvider";
import { PARTY_ROLE_LABEL } from "@/lib/party-roles";
import { proceedingsContent, summonsContent, type NoticeParty } from "@/lib/notices";
import { COURT_BODY_STYLE, SELECTABLE_COURT_BODIES, defaultCourtBody, resolveCourtBody } from "@/lib/warrants";
import { UserChip } from "@court/ui/user-chip";
import CourtPicker from "@/components/CourtPicker";
import { ROLE_IN_CASE, SIDE_LABEL, formatInZone, statusBadgeStyle } from "@/lib/ui/format";
import { runAfterEffect } from "@/lib/ui/run-after-effect";

type Status = { id: string; name: string; color: string; isTerminal: boolean; requiresApproval: boolean };
type Party = { id: string; role: string; name: string; passport: string; position: string; userId: string | null; discordUserId: string | null; discordName: string; note: string };
type RosterMember = { userId: string; name: string; position: string; positions: string[]; signatureImage: string | null };
type Detail = {
  id: string;
  title: string;
  url: string;
  author: string | null;
  environment: { id: string; label: string } | null;
  status: Status | null;
  hearingAt: string | null;
  hearingPlace: string | null;
  hearingPlaceLabel: string | null;
  hearingPlaceGenitive?: string | null;
  hearingIsOpen: boolean;
  assignments: { memberId: string; userId: string; name: string; role: string; isPresiding: boolean }[];
  participants: { id: string; externalName: string; side: string }[];
  parties: Party[];
  presiding: { userId: string; name: string; position: string } | null;
  roster: RosterMember[];
  canManage: boolean;
  canWork: boolean;
  access?: { canChangePresiding?: boolean };
  pendingApproval: { statusName: string } | null;
  statuses: Status[];
  places: { value: string; label: string }[];
  timezone: string;
  hearingRules: { minLeadHours: number; minGapMinutes: number };
  documents: { id: string; seq: number; title: string; documentNumber: string | null; ownerName: string; voidedAt: string | null }[];
  warrants: { id: string; number: string; subject: string; status: string }[];
  notes: { id: string; author: string; body: string; createdAt: string; authorId: string }[];
  evidence: { id: string; exhibit: string; title: string; note: string; link: string; status: string; heldBy: string }[];
  motions: { id: string; title: string; body: string; author: string; status: string; resolution: string }[];
};

const PEOPLE_ROLES = ["PLAINTIFF", "DEFENDANT", "WITNESS", "PROSECUTOR", "OTHER"] as const;
const STAFF_ROLES = ["COLLEGIUM", "SECRETARY"] as const;

const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU") === b.replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU");

function httpLink(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function localValue(value: string | null, timeZone: string) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

function earliestLocal(minLeadHours: number, timeZone: string) {
  return localValue(new Date(Date.now() + minLeadHours * 3_600_000).toISOString(), timeZone);
}

type HearingProblem = { kind: "LEAD_TIME" | "SLOT_TAKEN" | "OTHER"; text: string; earliestLocal: string; earliestAt: string; showEarliest: boolean } | null;

export default function CasePage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const toast = useToast();
  const ask = useConfirm();
  const { viewer } = useViewer();
  const [noticeCourt, setNoticeCourt] = useState("");
  const [item, setItem] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [statusId, setStatusId] = useState("");
  const [hearingLocal, setHearingLocal] = useState("");
  const [place, setPlace] = useState("");
  const [hearingOpen, setHearingOpen] = useState(true);
  const [hearingProblem, setHearingProblem] = useState<HearingProblem>(null);
  const [hearingBusy, setHearingBusy] = useState(false);
  const [note, setNote] = useState("");
  const [evidence, setEvidence] = useState({ title: "", note: "", link: "" });
  const [motion, setMotion] = useState({ title: "", body: "" });
  const [party, setParty] = useState<{ role: string; name: string; passport: string; discordUserId: string; discordName: string }>({
    role: "PLAINTIFF",
    name: "",
    passport: "",
    discordUserId: "",
    discordName: "",
  });
  const [staff, setStaff] = useState({ role: "COLLEGIUM", userId: "" });
  const [queue, setQueue] = useState<NoticeJob[]>([]);
  const [summonsTarget, setSummonsTarget] = useState<NoticeParty | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/cases/${params.id}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || "Обращение не найдено");
        return;
      }
      setError("");
      setItem(d);
      setStatusId(d.status?.id || "");
      setHearingLocal(localValue(d.hearingAt, d.timezone));
      setPlace(d.hearingPlace || d.places?.[0]?.value || "");
      setHearingOpen(d.hearingIsOpen !== false);
    } catch {
      setError("Сервер не отвечает. Проверьте соединение и повторите.");
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => runAfterEffect(load), [load]);

  async function call(url: string, method: string, body?: unknown) {
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      toast(d.error || "Действие не выполнено", "error");
      return null;
    }
    return d;
  }

  async function changeStatus() {
    const d = await call(`/api/cases/${params.id}/status`, "PATCH", { statusId });
    if (d) toast(d.awaitingApproval ? d.message || "Заявка отправлена" : d.changed ? "Статус изменён" : "Статус не изменился", d.changed || d.awaitingApproval ? "ok" : "info");
    load();
  }

  async function saveHearing() {
    if (!item) return;
    const earliestAt = new Date(Date.now() + item.hearingRules.minLeadHours * 3_600_000).toISOString();
    const earliest = localValue(earliestAt, item.timezone);
    if (hearingLocal !== localValue(item.hearingAt, item.timezone) && hearingLocal < earliest) {
      setHearingProblem({
        kind: "LEAD_TIME",
        text: `Заседание назначается не раньше чем через ${item.hearingRules.minLeadHours} ч от текущего времени.`,
        earliestLocal: earliest,
        earliestAt,
        showEarliest: true,
      });
      return;
    }
    setHearingBusy(true);
    try {
      const r = await fetch(`/api/cases/${params.id}/hearing`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ local: hearingLocal, place, isOpen: hearingOpen }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setHearingProblem({
          kind: d.reason === "LEAD_TIME" ? "LEAD_TIME" : d.reason === "SLOT_TAKEN" ? "SLOT_TAKEN" : "OTHER",
          text: d.error || "Заседание не назначено",
          earliestLocal: earliest,
          earliestAt,
          showEarliest: false,
        });
        return;
      }
      setHearingProblem(null);
      toast(d.changed ? "Заседание назначено, объявление уйдёт в Discord" : "Заседание без изменений", d.changed ? "ok" : "info");
      load();
    } finally {
      setHearingBusy(false);
    }
  }

  async function cancelHearing() {
    const ok = await ask({
      title: "Отменить назначенное заседание?",
      confirmLabel: "Отменить заседание",
      cancelLabel: "Оставить",
      tone: "danger",
    });
    if (!ok) return;
    setHearingProblem(null);
    if (await call(`/api/cases/${params.id}/hearing`, "DELETE")) toast("Заседание отменено", "ok");
    load();
  }

  async function addParty(data: Record<string, unknown>) {
    if (await call(`/api/cases/${params.id}/parties`, "POST", data)) load();
  }

  async function removeParty(p: Party) {
    const ok = await ask({
      title: `Убрать «${p.name}» из состава участников?`,
      confirmLabel: "Убрать",
      tone: "danger",
    });
    if (!ok) return;
    if (await call(`/api/cases/${params.id}/parties?partyId=${p.id}`, "DELETE")) {
      toast("Участник убран", "ok");
      load();
    }
  }

  const noticeSource = item && {
    caseTitle: item.title,
    hearingAt: item.hearingAt,
    hearingPlace: item.hearingPlace,
    hearingPlaceLabel: item.hearingPlaceLabel,
    hearingPlaceGenitive: item.hearingPlaceGenitive ?? null,
    timezone: item.timezone,
    presiding: item.presiding
      ? {
          ...item.presiding,
          position: item.presiding.position || item.roster.find((r) => r.userId === item.presiding?.userId)?.position || "",
          signatureImage: item.roster.find((r) => r.userId === item.presiding?.userId)?.signatureImage ?? null,
        }
      : viewer
        ? {
            name: viewer.user.signerName || viewer.user.name,
            position: viewer.user.signerPosition || viewer.user.position || viewer.user.positions[0] || "",
            signatureImage: viewer.user.signatureImage ?? null,
          }
        : null,
  };
  const noticeParties: NoticeParty[] = (item?.parties || []).filter((p) => (PEOPLE_ROLES as readonly string[]).includes(p.role)).map((p) => ({ id: p.id, name: p.name, passport: p.passport, role: p.role }));

  const role = viewer?.user.role;
  const autoCourt = defaultCourtBody(role, item?.title);
  const noticeBody = SELECTABLE_COURT_BODIES.find((x) => x.id === noticeCourt)?.id ?? autoCourt;
  const noticeStyle = COURT_BODY_STYLE[resolveCourtBody(role, noticeBody, item?.title)];

  function summonsFor(parties: NoticeParty[]) {
    if (!noticeSource) return;
    if (!parties.length) return toast("Добавьте участников в блоке «Стороны и участники»", "error");
    setQueue(parties.map((p) => ({ id: `${p.id}-${Date.now()}`, fileName: `Повестка-${p.name}`, content: summonsContent(noticeSource, p), style: noticeStyle })));
  }
  function proceedingsFor(party: NoticeParty) {
    if (!noticeSource) return;
    setQueue([{ id: `proceedings-${party.id}-${Date.now()}`, fileName: `Уведомление-${party.name}`, content: proceedingsContent(noticeSource, [party]), style: noticeStyle }]);
  }
  function proceedingsNotice() {
    if (!noticeSource) return;
    setQueue([{ id: `proceedings-${Date.now()}`, fileName: `Уведомление-${item?.title || "дело"}`, content: proceedingsContent(noticeSource, noticeParties), style: noticeStyle }]);
  }

  if (error) return <div className="page-shell"><div className="card"><ErrorState message={error} onRetry={load} /></div></div>;
  if (!item) return <div className="page-shell"><div className="card"><Loading label="Загружаем обращение…" /></div></div>;

  const people = item.parties.filter((p) => (PEOPLE_ROLES as readonly string[]).includes(p.role));
  const staffParties = item.parties.filter((p) => (STAFF_ROLES as readonly string[]).includes(p.role));
  const readOnly = !item.canWork;
  const minHearing = earliestLocal(item.hearingRules.minLeadHours, item.timezone);

  const sides = [
    ...people.map((p) => ({ key: p.id, name: p.name, role: PARTY_ROLE_LABEL[p.role] || p.role })),
    ...item.participants
      .filter((p) => !people.some((x) => sameText(x.name, p.externalName)))
      .map((p) => ({ key: p.id, name: p.externalName, role: SIDE_LABEL[p.side] || p.side })),
  ];

  type BoardRow = { key: string; userId: string; name: string; position: string; roles: string[] };
  const boardRows: BoardRow[] = [];
  const addBoardRow = (key: string, userId: string, name: string, role: string, position = "") => {
    const found = boardRows.find((r) => (userId && r.userId === userId) || (!userId && !r.userId && sameText(r.name, name)));
    if (found) {
      if (!found.roles.some((x) => sameText(x, role))) found.roles.push(role);
      if (!found.position && position) found.position = position;
      return;
    }
    boardRows.push({ key, userId, name, position, roles: [role] });
  };
  const boardRole = (r: BoardRow) => [...r.roles, ...(r.position && !r.roles.some((x) => sameText(x, r.position)) ? [r.position] : [])].join(" · ");
  const presidingUserId = item.presiding?.userId || "";
  item.assignments.forEach((a) => addBoardRow(`assignment-${a.memberId}-${a.role}`, a.userId, a.name, ROLE_IN_CASE[a.role] || a.role));
  if (item.presiding) addBoardRow(`presiding-${presidingUserId}`, presidingUserId, item.presiding.name, "Председательствующий", item.presiding.position);
  staffParties.forEach((p) => addBoardRow(`party-${p.id}`, p.userId || "", p.name, PARTY_ROLE_LABEL[p.role] || p.role, p.position));

  return (
    <div className="page-shell">
      <div className="page-head">
        <div className="min-w-0">
          <Link href="/cases" className="btn btn-secondary btn-back">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 18l-6-6 6-6" />
            </svg>
            Назад
          </Link>
          <h1 className={`page-title doc-text`}>{item.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            {item.environment && <span className="badge tone-neutral" title="Окружение">{item.environment.label}</span>}
            {item.canManage && <span className="badge tone-accent">Вы ведёте обращение</span>}
            {!item.canManage && item.canWork && <span className="badge tone-accent">Вы в составе заседания</span>}
            <a href={item.url} target="_blank" rel="noreferrer" className="text-accent underline">Тема на форуме</a>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/cases/${item.id}/packet`} className="btn btn-secondary">Материалы</Link>
        </div>
      </div>
      {readOnly && (
        <div className={`card mb-4 p-3 text-sm text-muted`}>
          Только просмотр.
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <section className={`card p-5`}>
            <h2 className="mb-3 text-lg font-bold">Статус обращения</h2>
            <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              {item.status ? (
                <span className="badge tone-neutral" style={statusBadgeStyle(item.status.color)}>{item.status.name}</span>
              ) : (
                <span className="badge tone-neutral">Без статуса</span>
              )}
              {item.pendingApproval && <span className="badge tone-accent">Ждёт решения: {item.pendingApproval.statusName}</span>}
            </div>
            {item.canManage ? (
              <div className="flex flex-wrap items-end gap-2">
                <select className={`field w-72!`} aria-label="Статус обращения" value={statusId} onChange={(e) => setStatusId(e.target.value)}>
                  {!item.status && <option value="">Без статуса</option>}
                  {item.statuses.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}{s.requiresApproval}</option>
                  ))}
                </select>
                <button className="btn btn-primary" onClick={changeStatus} disabled={!statusId || statusId === item.status?.id}>Применить</button>
              </div>
            ) : (
              <p className="text-sm text-muted">Статус меняет судья, назначенный на обращение, или руководство.</p>
            )}
          </section>

          <section className={`card p-5`}>
            <h2 className="mb-3 text-lg font-bold">Судебное заседание</h2>
            {item.hearingAt ? (
              <dl className="mb-4 grid gap-x-6 gap-y-3 rounded-[10px] border border-rule bg-inset p-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted">Дата и время</dt>
                  <dd className="mt-0.5 font-semibold">{formatInZone(item.hearingAt, item.timezone)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Место проведения</dt>
                  <dd className={`mt-0.5 font-semibold doc-text`}>{item.hearingPlaceLabel || "Не указано"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Тип заседания</dt>
                  <dd className="mt-0.5">{item.hearingIsOpen ? "Открытое" : "Закрытое"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Председательствующий</dt>
                  <dd className={`mt-0.5 doc-text`}>
                    {item.presiding ? `${item.presiding.name}${item.presiding.position ? ` — ${item.presiding.position}` : ""}` : "Не выбран"}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mb-4 text-sm text-muted">Заседание не назначено.</p>
            )}
            {item.hearingAt && (
              <div className="mb-4">
                <h3 className="label">Стороны заседания</h3>
                {item.participants.length ? (
                  <ul className="mt-1">
                    {item.participants.map((p) => (
                      <li key={p.id} className="person-line">
                        <span className="person-line-name doc-text">{p.externalName}</span>
                        <span className="person-line-role">{SIDE_LABEL[p.side] || p.side}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted"></p>
                )}
              </div>
            )}
            {item.canManage ? (
              <div className="space-y-4">
                {hearingProblem && (
                  <div className={hearingProblem.kind === "LEAD_TIME" ? "alert alert-warn" : "alert alert-danger"} role="alert">
                    <span className="flex-none text-[1rem] leading-[1.35]" aria-hidden>{hearingProblem.kind === "LEAD_TIME" ? "⏳" : "⚠"}</span>
                    <div className="min-w-0">
                      <b>{hearingProblem.kind === "LEAD_TIME" ? "Слишком близкая дата" : hearingProblem.kind === "SLOT_TAKEN" ? "Зал занят" : "Заседание не назначено"}</b>
                      {hearingProblem.text}
                      {hearingProblem.kind === "LEAD_TIME" && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {hearingProblem.showEarliest && (
                            <span>
                              Ближайшее возможное: <b>{formatInZone(hearingProblem.earliestAt, item.timezone)}</b>
                            </span>
                          )}
                          <button
                            type="button"
                            className={`btn btn-secondary px-2.5! py-1! text-xs!`}
                            onClick={() => {
                              setHearingLocal(hearingProblem.earliestLocal);
                              setHearingProblem(null);
                            }}
                          >
                            Подставить ближайшее возможное время
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                  <div>
                    <label className="label" htmlFor="hearing-at">Дата и время</label>
                    <DatePicker
                      id="hearing-at"
                      withTime
                      label="Дата и время заседания"
                      fieldClassName="py-[.55rem] pl-[.7rem] pr-10"
                      today={minHearing}
                      min={minHearing}
                      value={hearingLocal}
                      onChange={(value) => {
                        setHearingLocal(value);
                        setHearingProblem(null);
                      }}
                    />
                    <p className="mt-1 text-xs text-muted">
                      Не раньше чем через {item.hearingRules.minLeadHours} ч.
                    </p>
                  </div>
                  <div>
                    <label className="label" htmlFor="hearing-place">Место проведения</label>
                    <select id="hearing-place" className="field" value={place} onChange={(e) => { setPlace(e.target.value); setHearingProblem(null); }}>
                      {item.places.map((p) => (
                        <option key={p.value} value={p.value}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                  <div>
                    <label className="label" htmlFor="hearing-mode">Тип заседания</label>
                    <select id="hearing-mode" className="field" value={hearingOpen ? "open" : "closed"} onChange={(e) => setHearingOpen(e.target.value === "open")}>
                      <option value="open">Открытое</option>
                      <option value="closed">Закрытое</option>
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor="hearing-presiding">Председательствующий судья</label>
                    <select
                      id="hearing-presiding"
                      className="field"
                      disabled={!item.access?.canChangePresiding}
                      title={item.access?.canChangePresiding ? undefined : "Председательствующего меняет судья по обращению или руководство"}
                      value={item.presiding?.userId || ""}
                      onChange={async (e) => {
                        if (await call(`/api/cases/${params.id}/board`, "PATCH", { presidingUserId: e.target.value || null })) load();
                      }}
                    >
                      <option value="">— не выбран</option>
                      {item.roster.map((r) => (
                        <option key={r.userId} value={r.userId}>{r.name}{r.position ? ` — ${r.position}` : ""}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className="btn btn-primary" onClick={saveHearing} disabled={!hearingLocal || hearingBusy}>
                    {hearingBusy ? "Назначаем…" : item.hearingAt ? "Перенести заседание" : "Назначить заседание"}
                  </button>
                  {item.hearingAt && <button className="btn btn-danger" onClick={cancelHearing} disabled={hearingBusy}>Отменить заседание</button>}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted"></p>
            )}
          </section>

          <section className={`card p-5`}>
            <h2 className="mb-1 text-lg font-bold">Стороны и участники</h2>
            <div className="mb-4">
              {people.map((p) => (
                <div key={p.id} className="person-line-actions">
                  <div className="min-w-0">
                    <div className={`doc-text font-semibold`}>{p.name}</div>
                    <div className={`doc-text text-xs text-muted`}>
                      {PARTY_ROLE_LABEL[p.role] || p.role}
                      {p.passport ? ` · н.п. ${p.passport}` : ""}
                    </div>
                    {p.discordUserId && <UserChip user={{ discordUserId: p.discordUserId, name: p.discordName }} />}
                    {item.canManage && (
                      <div className="mt-1.5">
                        <DiscordUserPicker
                          modal
                          value={p.discordUserId ? { discordUserId: p.discordUserId, discordName: p.discordName } : null}
                          label={p.name}
                          onPick={async (user: DiscordUser) => {
                            if (await call(`/api/cases/${params.id}/parties`, "PATCH", { id: p.id, discordUserId: user.discordUserId, discordName: user.globalName || user.username })) {
                              toast("Discord-аккаунт привязан", "ok");
                              load();
                            }
                          }}
                          onClear={async () => {
                            if (await call(`/api/cases/${params.id}/parties`, "PATCH", { id: p.id, discordUserId: null })) load();
                          }}
                        />
                      </div>
                    )}
                  </div>
                  <div className="flex flex-none items-center gap-2">
                    <button className="btn btn-secondary btn-compact py-1.5" onClick={() => setSummonsTarget({ id: p.id, name: p.name, passport: p.passport, role: p.role })}>Повестка</button>
                    {item.canManage && <button className="btn-icon-box btn-remove" title="Убрать участника" aria-label={`Убрать ${p.name}`} onClick={() => removeParty(p)}>✕</button>}
                  </div>
                </div>
              ))}
            </div>
            {item.canManage && (
              <div className="space-y-2">
                <div className="grid gap-2 md:grid-cols-[minmax(0,1.2fr)_minmax(0,.8fr)_minmax(0,1fr)_auto]">
                  <input className="field" aria-label="Имя и фамилия участника" placeholder="Имя и фамилия" value={party.name} onChange={(e) => setParty({ ...party, name: e.target.value })} />
                  <input className="field" aria-label="Номер паспорта" placeholder="Номер паспорта" value={party.passport} onChange={(e) => setParty({ ...party, passport: e.target.value })} />
                  <select className="field" aria-label="Процессуальный статус" value={party.role} onChange={(e) => setParty({ ...party, role: e.target.value })}>
                    {PEOPLE_ROLES.map((r) => (
                      <option key={r} value={r}>{PARTY_ROLE_LABEL[r]}</option>
                    ))}
                  </select>
                  <button
                    className="btn btn-secondary"
                    onClick={async () => {
                      if (!party.name.trim()) return toast("Укажите имя и фамилию", "error");
                      await addParty({
                        role: party.role,
                        name: party.name,
                        passport: party.passport,
                        ...(party.discordUserId ? { discordUserId: party.discordUserId, discordName: party.discordName } : {}),
                      });
                      setParty({ role: party.role, name: "", passport: "", discordUserId: "", discordName: "" });
                    }}
                  >
                    Добавить
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <DiscordUserPicker
                    modal
                    value={party.discordUserId ? { discordUserId: party.discordUserId, discordName: party.discordName } : null}
                    onPick={(user: DiscordUser) =>
                      setParty((current) => ({
                        ...current,
                        name: current.name.trim() || user.globalName || user.username,
                        discordUserId: user.discordUserId,
                        discordName: user.globalName || user.username,
                      }))
                    }
                    onClear={() => setParty((current) => ({ ...current, discordUserId: "", discordName: "" }))}
                  />
                  <span className="text-xs text-muted">Необязательно.</span>
                </div>
              </div>
            )}

            <h3 className="mb-2 mt-6 text-sm font-bold uppercase tracking-[.08em] text-muted">Судьи коллегии и секретари</h3>
            <div className="mb-3">
              {staffParties.map((p) => (
                <div key={p.id} className="person-line-actions">
                  <div className="min-w-0">
                    <div className={`doc-text font-semibold`}>{p.name}</div>
                    <div className={`doc-text text-xs text-muted`}>{PARTY_ROLE_LABEL[p.role] || p.role}{p.position ? ` · ${p.position}` : ""}</div>
                  </div>
                  {item.canManage && <button className="btn-icon-box btn-remove" title="Убрать из состава заседания" aria-label={`Убрать ${p.name} из состава заседания`} onClick={() => removeParty(p)}>✕</button>}
                </div>
              ))}
            </div>
            {item.canManage && (
              <div className="grid gap-2 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto]">
                <select className="field" aria-label="Сотрудник состава" value={staff.userId} onChange={(e) => setStaff({ ...staff, userId: e.target.value })}>
                  <option value="">— выберите из состава</option>
                  {item.roster.map((r) => (
                    <option key={r.userId} value={r.userId}>{r.name}{r.position ? ` — ${r.position}` : ""}</option>
                  ))}
                </select>
                <select className="field" aria-label="Роль в заседании" value={staff.role} onChange={(e) => setStaff({ ...staff, role: e.target.value })}>
                  {STAFF_ROLES.map((r) => (
                    <option key={r} value={r}>{PARTY_ROLE_LABEL[r]}</option>
                  ))}
                </select>
                <button
                  className="btn btn-secondary"
                  onClick={async () => {
                    const member = item.roster.find((r) => r.userId === staff.userId);
                    if (!member) return toast("Выберите сотрудника из состава", "error");
                    await addParty({ role: staff.role, name: member.name, position: member.position || member.positions[0] || "", userId: member.userId });
                    setStaff({ ...staff, userId: "" });
                  }}
                >
                  Добавить
                </button>
              </div>
            )}
          </section>

          <section className={`card p-5`}>
            <h2 className="mb-1 text-lg font-bold">Уведомления</h2>
            {role !== "FEDERAL_JUDGE" && (
              <div className="mb-3">
                <CourtPicker id="notice-court" label="Суд на бланке" value={noticeBody} onChange={setNoticeCourt} />
              </div>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-rule p-3">
                <button className={`btn btn-secondary w-full`} onClick={() => summonsFor(noticeParties)} disabled={Boolean(queue.length)}>
                  {queue.length ? "Готовим…" : `Судебные повестки о судебном заседании: всем сторонам`}
                </button>
              </div>
              <div className="rounded-xl border border-rule p-3">
                <button className={`btn btn-secondary w-full`} onClick={proceedingsNotice} disabled={Boolean(queue.length)}>
                  Уведомление о начале судопроизводства
                </button>
              </div>
            </div>
            {!item.presiding && (
              <div className={`alert alert-warn mt-3`} role="alert">
                <div className="min-w-0">
                  <b>Сначала выберите председательствующего</b>
                </div>
              </div>
            )}
          </section>

          <section className={`card p-5`}>
            <h2 className="mb-3 text-lg font-bold">Документы и ордера</h2>
            {item.documents.map((d) => (
              <Link key={d.id} href={`/docflow/act/${d.seq}`} className="list-row">
                <span className="doc-text">{d.documentNumber ? `${d.documentNumber} · ` : ""}{d.title}</span>
                <span className="text-xs text-muted">{d.voidedAt ? "аннулирован · " : ""}{d.ownerName}</span>
              </Link>
            ))}
            {item.warrants.map((w) => (
              <Link key={w.id} href={`/warrants/${w.id}`} className="list-row">
                <span className="doc-text">{w.number} · {w.subject}</span>
                <span className="text-xs text-muted">{w.status}</span>
              </Link>
            ))}
            {!item.documents.length && !item.warrants.length && <p className="p-3 text-sm text-muted">Пока пусто</p>}
          </section>

          <section className={`card p-5`}>
            <h2 className="mb-3 text-lg font-bold">Ходатайства</h2>
            {item.motions.map((m) => (
              <div key={m.id} className="mb-3 rounded-xl border border-rule p-3">
                <div className="flex items-start justify-between gap-2">
                  <b className="doc-text">{m.title}</b>
                  <span className="badge tone-neutral">{m.status === "GRANTED" ? "Удовлетворено" : m.status === "DENIED" ? "Отклонено" : "Подано"}</span>
                </div>
                {m.body && <p className={`doc-text mt-1 text-sm text-muted`}>{m.body}</p>}
                {m.resolution && <p className={`doc-text mt-1 text-sm`}>Резолюция: {m.resolution}</p>}
                {item.canManage && m.status === "FILED" && (
                  <div className="mt-2 flex gap-2">
                    <button className="btn btn-secondary btn-compact" onClick={async () => { await call(`/api/cases/${item.id}/motions`, "PATCH", { id: m.id, status: "GRANTED" }); load(); }}>Удовлетворить</button>
                    <button className="btn btn-secondary btn-compact" onClick={async () => { await call(`/api/cases/${item.id}/motions`, "PATCH", { id: m.id, status: "DENIED" }); load(); }}>Отклонить</button>
                  </div>
                )}
              </div>
            ))}
            {!readOnly && (
              <div className="grid gap-2 md:grid-cols-[1fr_2fr_auto]">
                <input className="field" aria-label="Название ходатайства" placeholder="Ходатайство" value={motion.title} onChange={(e) => setMotion({ ...motion, title: e.target.value })} />
                <input className="field" aria-label="Суть ходатайства" placeholder="Суть" value={motion.body} onChange={(e) => setMotion({ ...motion, body: e.target.value })} />
                <button className="btn btn-secondary" onClick={async () => { if (await call(`/api/cases/${item.id}/motions`, "POST", motion)) setMotion({ title: "", body: "" }); load(); }}>Добавить</button>
              </div>
            )}
          </section>
        </div>

        <div className="space-y-5">
          <section className={`card p-5`}>
            <h2 className="mb-3 text-lg font-bold">Состав суда по обращению</h2>
            <AsyncState loading={loading && !item} error="" empty={!boardRows.length} emptyTitle="Пока пусто">
              {boardRows.map((r) => (
                <div key={r.key} className="person-line">
                  <span className="person-line-name doc-text">{r.name}</span>
                  <span className="person-line-role">{boardRole(r)}</span>
                </div>
              ))}
            </AsyncState>
          </section>
          <section className={`card p-5`}>
            <h2 className="mb-3 text-lg font-bold">Стороны</h2>
            <AsyncState loading={false} error="" empty={!sides.length} emptyTitle="Пока пусто">
              {sides.map((p) => (
                <div key={p.key} className="person-line">
                  <span className="person-line-name doc-text">{p.name}</span>
                  <span className="person-line-role">{p.role}</span>
                </div>
              ))}
            </AsyncState>
          </section>
          <section className={`card p-5`}>
            <h2 className="mb-3 text-lg font-bold">Доказательства</h2>
            {item.evidence.map((e) => (
              <div key={e.id} className="grid gap-1 py-[.6rem] px-0 border-b border-b-rule last-of-type:border-b-0">
                <div className="person-line-name doc-text"><b>{e.exhibit}</b> · {e.title}</div>
                {e.note && <p className={`m-0 text-[.86rem] leading-[1.45] text-ink doc-text`}>{e.note}</p>}
                {e.link &&
                  (httpLink(e.link) ? (
                    <a className={`doc-text text-[.82rem] font-semibold leading-[1.4] text-accent hover:underline hover:underline-offset-[3px]`} href={httpLink(e.link)!} target="_blank" rel="noreferrer">{e.link}</a>
                  ) : (
                    <div className={`doc-text text-[.82rem] leading-[1.4] text-muted`}>{e.link}</div>
                  ))}
              </div>
            ))}
            {!readOnly && (
              <>
                <input className={`field mt-2`} aria-label="Наименование доказательства" placeholder="Наименование" value={evidence.title} onChange={(e) => setEvidence({ ...evidence, title: e.target.value })} />
                <textarea className={`field wrap-anywhere [word-break:break-word] mt-2 min-h-16`} aria-label="Описание доказательства" placeholder="Описание" value={evidence.note} onChange={(e) => setEvidence({ ...evidence, note: e.target.value })} />
                <input className={`field mt-2`} aria-label="Ссылка на доказательство" placeholder="Ссылка" value={evidence.link} onChange={(e) => setEvidence({ ...evidence, link: e.target.value })} />
                <button className={`btn btn-secondary mt-2 w-full`} onClick={async () => { if (await call(`/api/cases/${item.id}/evidence`, "POST", evidence)) setEvidence({ title: "", note: "", link: "" }); load(); }}>Добавить</button>
              </>
            )}
          </section>
          <section className={`card p-5`}>
            <h2 className="mb-3 text-lg font-bold">Служебные заметки</h2>
            {!readOnly && (
              <>
                <textarea className={`field wrap-anywhere [word-break:break-word] min-h-20`} aria-label="Служебная заметка" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Видны только составу суда" />
                <button className={`btn btn-secondary mt-2 w-full`} onClick={async () => { if (await call(`/api/cases/${item.id}/notes`, "POST", { body: note })) setNote(""); load(); }}>Сохранить заметку</button>
              </>
            )}
            {item.notes.map((n) => (
              <div key={n.id} className="mt-3 rounded-xl border border-rule p-3">
                <div className="text-xs text-muted">{n.author} · {formatInZone(n.createdAt)}</div>
                <div className={`doc-text mt-1 text-sm`}>{n.body}</div>
              </div>
            ))}
          </section>
        </div>
      </div>

      <NoticeExporter job={queue[0] || null} onDone={() => setQueue((q) => q.slice(1))} />
      {summonsTarget && (
        <SummonsDialog
          party={summonsTarget}
          busy={Boolean(queue.length)}
          onClose={() => setSummonsTarget(null)}
          onPick={(kind) => {
            if (kind === "hearing") summonsFor([summonsTarget]);
            else proceedingsFor(summonsTarget);
            setSummonsTarget(null);
          }}
        />
      )}
    </div>
  );
}

// Повестка.
function SummonsDialog({
  party,
  busy,
  onPick,
  onClose,
}: {
  party: NoticeParty;
  busy: boolean;
  onPick: (kind: "hearing" | "proceedings") => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const options: { kind: "hearing" | "proceedings"; title: string; hint: string }[] = [
    { kind: "hearing", title: "О назначении судебного заседания", hint: "Вызов в судебное заседание: дата, время и место" },
    { kind: "proceedings", title: "О начале судопроизводства", hint: "Обращение принято к производству" },
  ];

  return (
    <div className={`modal-backdrop print:hidden!`} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="summons-title">
        <h2 id="summons-title" className="modal-title">Повестка</h2>
        <p className={`mt-[.35rem] text-[.875rem] text-muted wrap-anywhere doc-text`}>
          {party.name} · {PARTY_ROLE_LABEL[party.role] || party.role}
        </p>
        <div className="mt-4 grid gap-2" role="list">
          {options.map((option, index) => (
            <button
              key={option.kind}
              type="button"
              role="listitem"
              autoFocus={index === 0}
              disabled={busy}
              onClick={() => onPick(option.kind)}
              className="group flex w-full items-center gap-3 rounded-[10px] border border-rule bg-inset px-4 py-3 text-left transition-colors hover:border-accent hover:bg-accent-soft disabled:pointer-events-none disabled:opacity-50"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[.92rem] font-[650] text-ink">{option.title}</span>
                <span className="mt-[.15rem] block text-[.8rem] text-muted">{option.hint}</span>
              </span>
              <span aria-hidden className="flex-none text-muted transition-colors group-hover:text-accent">→</span>
            </button>
          ))}
        </div>
        <div className="mt-[1.1rem] flex justify-end">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Отмена
          </button>
        </div>
      </div>
    </div>
  );
}
