"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { retryAvatar } from "@court/ui/avatar";
import { UserChip } from "@court/ui/user-chip";

// Поиск пользователя Discord.
export type DiscordUser = {
  discordUserId: string;
  username: string;
  globalName: string | null;
  nickname?: string | null;
  avatarUrl: string | null;
  inStaff: boolean;
  userId: string | null;
  memberId?: string | null;
};

const DEBOUNCE_MS = 350;
const MAX_ROWS = 100;

let candidatesCache: { at: number; items: DiscordUser[] } | null = null;
async function loadCandidates(): Promise<DiscordUser[]> {
  if (candidatesCache && Date.now() - candidatesCache.at < 60_000) return candidatesCache.items;
  const response = await fetch("/api/discord/candidates", { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Список пользователей не загрузился");
  candidatesCache = { at: Date.now(), items: (data.items as DiscordUser[]) || [] };
  return candidatesCache.items;
}

const displayName = (user: DiscordUser) => user.nickname || user.globalName || null;

export default function DiscordUserPicker({
  value,
  label = "",
  onPick,
  onClear,
  modal = false,
}: {
  value: { discordUserId: string; discordName: string } | null;
  label?: string;
  onPick: (user: DiscordUser) => void;
  onClear: () => void;
  modal?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [candidates, setCandidates] = useState<DiscordUser[] | null>(null);
  const [candidatesError, setCandidatesError] = useState("");
  const [remoteResult, setRemoteResult] = useState<{ q: string; items: DiscordUser[]; error: string | null } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open || candidates) return;
    let cancelled = false;
    loadCandidates()
      .then((items) => !cancelled && setCandidates(items))
      .catch((e: unknown) => {
        if (cancelled) return;
        setCandidates([]);
        setCandidatesError(e instanceof Error ? e.message : "Список пользователей не загрузился");
      });
    return () => {
      cancelled = true;
    };
  }, [open, candidates]);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const needle = query.trim().toLowerCase().replace(/^@/, "");
  const local = useMemo(() => {
    const list = candidates ?? [];
    if (!needle) return list;
    return list.filter((user) =>
      [user.username, user.globalName, user.nickname, user.discordUserId].some((field) => field?.toLowerCase().includes(needle)),
    );
  }, [candidates, needle]);

  const needRemote = open && candidates !== null && debounced.length >= 2 && local.length === 0;
  useEffect(() => {
    if (!needRemote) return;
    let cancelled = false;
    fetch(`/api/discord/lookup?q=${encodeURIComponent(debounced)}`, { cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || "Поиск не выполнен");
        return data as { items: DiscordUser[] };
      })
      .then((data) => !cancelled && setRemoteResult({ q: debounced, items: data.items || [], error: null }))
      .catch((e: unknown) => {
        if (!cancelled) setRemoteResult({ q: debounced, items: [], error: e instanceof Error ? e.message : "Поиск не выполнен" });
      });
    return () => {
      cancelled = true;
    };
  }, [needRemote, debounced]);
  const current = needRemote && remoteResult?.q === debounced ? remoteResult : null;
  const remote = current?.items ?? [];
  const remoteState: "idle" | "loading" | "error" = !needRemote ? "idle" : !current ? "loading" : current.error ? "error" : "idle";
  const remoteError = current?.error ?? "";

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (modal) return;
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, modal]);

  const looksLikeId = /^\d{17,20}$/.test(debounced);

  if (value) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted">
        <UserChip user={{ discordUserId: value.discordUserId, name: value.discordName }} />
        <button type="button" className="btn btn-secondary btn-compact" onClick={onClear}>
          Отвязать
        </button>
      </div>
    );
  }

  const rows = local.length ? local : remote;
  const pick = (user: DiscordUser) => {
    onPick(user);
    setOpen(false);
    setQuery("");
  };

  const search = (
    <input
      className={`field py-1.5! text-sm!`}
      type="search"
      autoFocus
      role="combobox"
      aria-expanded
      aria-controls={listId}
      aria-label="Имя или Discord ID"
      placeholder="Введите имя или Discord ID"
      value={query}
      onChange={(e) => setQuery(e.target.value)}
    />
  );

  const list = (
    <div id={listId} className={`lookup-list ${modal ? "flex-1" : "lookup-popup"}`} role="listbox" aria-label="Пользователи Discord">
      {candidates === null ? (
        <p className="lookup-message">Загружаем список…</p>
      ) : rows.length > 0 ? (
        <>
          {rows.slice(0, MAX_ROWS).map((user) => {
            const alias = displayName(user);
            return (
              <button key={user.discordUserId} type="button" role="option" aria-selected={false} className="lookup-option" onClick={() => pick(user)}>
                {user.avatarUrl ? (
                  <img src={user.avatarUrl} onError={retryAvatar} alt="" className="lookup-avatar" />
                ) : (
                  <span className="lookup-avatar" aria-hidden>
                    {(alias || user.username).charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="lookup-text">
                  <span className="lookup-name">{user.username}</span>
                  <span className="lookup-meta">ID: {user.discordUserId}</span>
                </span>
                {alias && alias !== user.username && <span className="lookup-alias">{alias}</span>}
                {user.inStaff && <span className="badge tone-neutral">в составе</span>}
              </button>
            );
          })}
          {rows.length > MAX_ROWS && <p className="lookup-message">Показаны первые {MAX_ROWS} из {rows.length} — уточните поиск.</p>}
        </>
      ) : remoteState === "loading" ? (
        <p className="lookup-message">В списке нет — ищем в Discord…</p>
      ) : remoteState === "error" ? (
        <p className="lookup-message text-danger">{remoteError}</p>
      ) : needle.length < 2 ? (
        <p className="lookup-message">{candidatesError || "Список пуст. Введите Discord ID — по нему человек находится, даже если его нет на сервере."}</p>
      ) : (
        <p className="lookup-message">
          {looksLikeId ? "Discord не знает такого пользователя. Проверьте ID." : "Никого не нашлось. Если человека нет на сервере, укажите его Discord ID."}
        </p>
      )}
    </div>
  );

  const trigger = (
    <button type="button" className="btn btn-secondary btn-compact py-1.5" onClick={() => setOpen(true)}>
      Привязать Discord{label ? `: ${label}` : ""}
    </button>
  );

  if (modal) {
    return (
      <>
        {trigger}
        {open &&
          createPortal(
            <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
              <div className="modal modal-wide" role="dialog" aria-modal="true" aria-label="Выбор пользователя Discord" ref={box}>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="modal-title">Выбор пользователя Discord</h3>
                    <p className="modal-description mt-1">{label ? `Для: ${label}. ` : ""}Выберите из списка или найдите по имени и Discord ID</p>
                  </div>
                  <button type="button" className="btn-icon size-8 rounded-lg" aria-label="Закрыть" onClick={() => setOpen(false)}>
                    ✕
                  </button>
                </div>
                {search}
                {list}
              </div>
            </div>,
            document.body,
          )}
      </>
    );
  }

  return (
    <div className="relative" ref={box}>
      {!open ? (
        trigger
      ) : (
        <div className="relative min-w-[min(100%,22rem)]">
          {search}
          {list}
        </div>
      )}
    </div>
  );
}
