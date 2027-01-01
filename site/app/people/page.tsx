"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import DiscordUserPicker, { type DiscordUser } from "@/components/DiscordUserPicker";
import { useViewer } from "@/components/ViewerProvider";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { AsyncState, Loading } from "@/components/ui/States";
import { useToast } from "@/components/ui/Toast";
import { UserChip } from "@court/ui/user-chip";
import { IMMUNE_OFFICES, officeLabel } from "@/lib/immunity";
import { WARRANT_STATUSES } from "@/lib/warrants";

type Card = {
  id: string | null;
  name: string;
  aka: string;
  office: string;
  immune: boolean;
  note: string;
  passport: string;
  discordUserId: string | null;
  discordName: string;
  cases?: { id: string; title: string; status: string; role: string }[];
  warrants?: { id: string; number: string; status: string; type: string; subject: string }[];
};

type Form = {
  name: string;
  aka: string;
  passport: string;
  office: string;
  immune: boolean;
  note: string;
  discordUserId: string | null;
  discordName: string;
};

const EMPTY_FORM: Form = { name: "", aka: "", passport: "", office: "", immune: false, note: "", discordUserId: null, discordName: "" };
const PAGE_SIZE = 30;
const FORM_FIELD = "grid min-w-0 gap-[.4rem] [&>span]:text-[.88rem] [&>span]:font-bold [&>span]:text-ink";
const SEARCH_DEBOUNCE_MS = 300;

function PeopleWorkspace() {
  const params = useSearchParams();
  const toast = useToast();
  const ask = useConfirm();
  const canDelete = Boolean(useViewer().viewer?.access.canManageCases);
  const [q, setQ] = useState(params.get("q") || "");
  const [list, setList] = useState<Card[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [sel, setSel] = useState<Card | null>(null);
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [loading, setLoading] = useState(true);
  const request = useRef(0);

  const load = useCallback(
    async (value: string, size: number, signal?: AbortSignal) => {
      const mine = ++request.current;
      setLoading(true);
      try {
        const search = new URLSearchParams({ page: "1", pageSize: String(size) });
        if (value.trim().length >= 2) search.set("q", value.trim());
        const r = await fetch(`/api/people?${search}`, { cache: "no-store", signal });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error((d as { error?: string }).error || "Не удалось загрузить досье");
        if (mine !== request.current) return;
        const items: Card[] = Array.isArray(d.items) ? d.items : [];
        setList(items);
        setTotal(Number(d.total) || items.length);
        setListError("");
        setSel((current) => (current && items.some((p) => p.name === current.name) ? current : items[0] ?? null));
      } catch (e) {
        if ((e as Error)?.name === "AbortError" || mine !== request.current) return;
        setListError(e instanceof Error ? e.message : "Не удалось загрузить досье");
      } finally {
        if (mine === request.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => void load(q, pageSize, controller.signal), SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, pageSize, load]);

  const pickDiscord = (user: DiscordUser) =>
    setForm((f) => ({ ...f, discordUserId: user.discordUserId, discordName: user.globalName || user.username, name: f.name || user.globalName || user.username }));

  async function create() {
    if (saving) return;
    setError("");
    setSaving(true);
    try {
      const r = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || "Не удалось завести карточку");
        return;
      }
      setForm(EMPTY_FORM);
      setFormOpen(false);
      setSel(d);
      toast("Карточка заведена", "ok");
      void load(q, pageSize);
    } finally {
      setSaving(false);
    }
  }

  async function remove(card: Card) {
    if (!card.id) return;
    const ok = await ask({ title: `Удалить «${card.name}» из «Досье»?`, confirmLabel: "Удалить", tone: "danger" });
    if (!ok) return;
    const r = await fetch(`/api/people?id=${encodeURIComponent(card.id)}`, { method: "DELETE" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      toast(d.error || "Не удалось удалить карточку", "error");
      return;
    }
    setSel(null);
    toast("Карточка удалена", "ok");
    void load(q, pageSize);
  }

  const searching = q.trim().length >= 2;

  return (
    <main className={`split lg:grid-cols-[minmax(280px,38%)_1fr]`}>
      <section className="split-list">
        <div className="border-b border-rule px-3 py-3">
          <div className="flex justify-end gap-2">
            <button type="button" className={`btn btn-primary py-1.5!`} onClick={() => setFormOpen((v) => !v)} aria-expanded={formOpen}>
              {formOpen ? "Закрыть" : "Добавить человека"}
            </button>
          </div>
          <input
            className={`field mt-2 py-1.5!`}
            type="search"
            aria-label="Поиск по досье"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPageSize(PAGE_SIZE);
            }}
            placeholder="Имя, AKA, паспорт или Discord"
          />
        </div>
        <AsyncState
          loading={loading && !list.length}
          error={listError}
          empty={!list.length}
          emptyTitle={"Пока пусто" }
          onRetry={() => void load(q, pageSize)}
          loadingLabel="Ищем…"
        >
          {list.map((p) => (
            <button key={p.id || p.name} onClick={() => setSel(p)} className={`list-row w-full text-left ${sel?.name === p.name ? "bg-accent-soft" : ""}`}>
              <div className="font-medium">{p.name}</div>
              <div className="text-[11px] text-muted">
                {[p.aka, p.passport, p.office ? officeLabel(p.office) : ""].filter(Boolean).join(" · ") || "карточка"}
                {p.immune ? " · иммунитет" : ""}
              </div>
            </button>
          ))}
          {!searching && list.length < total && (
            <div className="p-3">
              <button className={`btn btn-secondary w-full`} onClick={() => setPageSize((size) => size + PAGE_SIZE)} disabled={loading}>
                Показать ещё ({total - list.length})
              </button>
            </div>
          )}
        </AsyncState>
      </section>

      <aside className={`split-inspect p-5`}>
        {formOpen && (
          <div className={`card mb-6 p-4`}>
            <h2 className="text-sm font-semibold">Новая карточка</h2>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <label className={FORM_FIELD}>
                <span>ФИО</span>
                <input className="field" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Имя Фамилия" />
              </label>
              <label className={FORM_FIELD}>
                <span>Статья</span>
                <input className="field" value={form.aka} onChange={(e) => setForm({ ...form, aka: e.target.value })} placeholder="8.3 УК" />
              </label>
              <label className={FORM_FIELD}>
                <span>Номер паспорта</span>
                <input className="field" value={form.passport} onChange={(e) => setForm({ ...form, passport: e.target.value })} placeholder="Например, 12345" />
              </label>
              <label className={FORM_FIELD}>
                <span>Должность (иммунитет)</span>
                <select className="field" value={form.office} onChange={(e) => setForm({ ...form, office: e.target.value, immune: Boolean(e.target.value) })}>
                  <option value="">Нет</option>
                  {IMMUNE_OFFICES.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className={`${FORM_FIELD} md:col-span-2`}>
                <span>Discord</span>
                <DiscordUserPicker
                  value={form.discordUserId ? { discordUserId: form.discordUserId, discordName: form.discordName } : null}
                  onPick={pickDiscord}
                  onClear={() => setForm({ ...form, discordUserId: null, discordName: "" })}
                />
              </div>
              <label className={`${FORM_FIELD} md:col-span-2`}>
                <span>Заметка</span>
                <textarea className={`field min-h-16`} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Что важно знать о человеке" />
              </label>
            </div>
            {error && <div className="mt-2 text-sm text-danger" role="alert">{error}</div>}
            <div className="mt-3 flex gap-2">
              <button onClick={create} className="btn btn-primary" disabled={saving || !form.name.trim()}>
                {saving ? "Заводим…" : "Завести карточку"}
              </button>
              <button onClick={() => { setForm(EMPTY_FORM); setFormOpen(false); setError(""); }} className="btn btn-secondary">
                Отмена
              </button>
            </div>
          </div>
        )}

        {sel ? (
          <div>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-xl font-semibold">{sel.name}</h2>
              {canDelete && sel.id && (
                <button type="button" className={`btn btn-danger py-1.5!`} onClick={() => void remove(sel)}>
                  Удалить из «Досье»
                </button>
              )}
            </div>
            <p className="text-sm text-muted">{sel.aka || "без AKA"}</p>
            <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="meta-label">Паспорт</dt>
                <dd className="meta-value">{sel.passport || "не указан"}</dd>
              </div>
              <div>
                <dt className="meta-label">Discord</dt>
                <dd className="meta-value">{sel.discordUserId ? <UserChip user={{ discordUserId: sel.discordUserId, name: sel.discordName }} /> : "не привязан"}</dd>
              </div>
              <div>
                <dt className="meta-label">Должность</dt>
                <dd className="meta-value">{sel.office ? officeLabel(sel.office) : "не указана"}</dd>
              </div>
              <div>
                <dt className="meta-label">Иммунитет</dt>
                <dd className="meta-value">{sel.immune ? "есть" : "нет"}</dd>
              </div>
            </dl>
            {sel.note && <p className="mt-4 whitespace-pre-wrap text-sm">{sel.note}</p>}
            {Boolean(sel.cases?.length || sel.warrants?.length) && (
              <div className="mt-6">
                <h3 className="text-sm font-semibold">Дела и ордера</h3>
                <p className="mt-1 text-xs text-muted">Дел: {sel.cases?.length || 0} · ордеров: {sel.warrants?.length || 0}</p>
                <div className="mt-3 space-y-1">
                  {(sel.cases || []).map((c) => (
                    <Link key={c.id} href={`/cases/${c.id}`} className="list-row">
                      {c.title}
                      <div className="text-xs text-muted">{c.role}</div>
                    </Link>
                  ))}
                  {(sel.warrants || []).map((w) => (
                    <Link key={w.id} href={`/warrants/${w.id}`} className={`list-row tabular-nums lining-nums`}>
                      {w.number} · {WARRANT_STATUSES[w.status] || w.status}
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {!sel.cases && (
              <button className={`btn btn-secondary mt-4`} onClick={() => setQ(sel.name)}>
                Найти дела и ордера
              </button>
            )}
          </div>
        ) : (
          !formOpen && <p className="text-sm text-muted">Выберите карточку или заведите новую.</p>
        )}
      </aside>
    </main>
  );
}

export default function PeoplePage() {
  return (
    <Suspense fallback={<main className="page-shell"><Loading /></main>}>
      <PeopleWorkspace />
    </Suspense>
  );
}
