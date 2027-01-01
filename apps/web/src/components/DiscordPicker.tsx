import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { retryAvatar } from "@court/ui/avatar";
import { api } from "../api/client";
import { ComboField, ComboMultiField, type ComboOption } from "./ComboField";
import type { ChannelKind, DirectoryChannel, DirectoryRole } from "../api/types";
import { Tag } from "./ui";

// Выбор канала.
export function ChannelPicker({
  channels,
  value,
  kind = "TEXT",
  onChange,
  disabled,
  only,
  placeholder = "Канал не выбран",
  emptyLabel = "Не отправлять",
}: {
  channels: DirectoryChannel[];
  value: string;
  kind?: ChannelKind;
  onChange: (channelId: string, kind: ChannelKind) => void;
  disabled?: boolean;
  // Только текстовые или только форумы — тогда тип канала не выбирается.
  only?: ChannelKind;
  placeholder?: string;
  emptyLabel?: string;
}) {
  const selected = channels.find((c) => c.id === value);
  const typeOf = (channel: DirectoryChannel): ChannelKind => (channel.isForum ? "FORUM" : "TEXT");

  // Тип меняет список выбора, а сохраняется вместе с выбранным каналом.
  const [mode, setMode] = useState<ChannelKind>(selected ? typeOf(selected) : kind);
  const [modeFor, setModeFor] = useState(value);
  if (modeFor !== value) {
    setModeFor(value);
    if (selected) setMode(typeOf(selected));
  }
  const effective = only ?? mode;

  const options = useMemo<ComboOption[]>(
    () =>
      channels
        .filter((channel) => typeOf(channel) === effective)
        .map((channel) => ({
          value: channel.id,
          label: channel.isForum ? `${channel.name} (форум)` : `#${channel.name}`,
          hint: channel.category ?? undefined,
        })),
    [channels, effective],
  );

  // Выбранный канал другого типа в списке не показываем, пока не выбран новый.
  const shown = selected && typeOf(selected) !== effective ? "" : value;

  return (
    <div className="flex flex-wrap items-start gap-2">
      <div className="min-w-48 flex-1">
        <ComboField
          options={options}
          value={shown}
          disabled={disabled}
          placeholder={placeholder}
          emptyLabel={emptyLabel}
          onChange={(channelId) => onChange(channelId, effective)}
        />

        {!selected && value && (
          <p className="form-hint">
            Канала нет среди доступных боту — уведомления в него не уйдут.
          </p>
        )}

        {effective === "FORUM" && !only && (
          <p className="form-hint">
            Каждое уведомление откроет новую ветку.
          </p>
        )}
      </div>

      {!only && (
        <select
          className="w-auto min-w-32 shrink-0"
          value={mode}
          disabled={disabled}
          aria-label="Тип канала"
          onChange={(e) => {
            const next = e.target.value as ChannelKind;
            setMode(next);
            // Канал, которого бот не видит, хранится как есть — сохраняем только тип.
            if (value && !selected) onChange(value, next);
          }}
        >
          <option value="TEXT">Канал</option>
          <option value="FORUM">Форум</option>
        </select>
      )}
    </div>
  );
}

// Выбор ролей.
export function RolePicker({
  roles,
  value,
  onChange,
}: {
  roles: DirectoryRole[];
  value: string[];
  onChange: (roleIds: string[]) => void;
  emptyHint?: string;
}) {
  const options = useMemo<ComboOption[]>(
    () => [
      ...roles.map((role) => ({
        value: role.id,
        label: role.name,
        color: role.color === "000000" ? "99a0ab" : role.color,
      })),
      ...value
        .filter((id) => !roles.some((r) => r.id === id))
        .map((id) => ({ value: id, label: id, hint: "нет на сервере" })),
    ],
    [roles, value],
  );

  return (
    <ComboMultiField
      options={options}
      value={value}
      onChange={onChange}
      placeholder="Добавить роль"
    />
  );
}

// Поиск пользователя Discord.
export function MemberLookup({
  serverId,
  value,
  onPick,
  allowExisting = false,
}: {
  serverId: string;
  value: string;
  onPick: (user: LookupResult | null) => void;
  allowExisting?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query]);

  const candidates = useQuery({
    queryKey: ["discord-candidates", serverId],
    queryFn: () => api.get<LookupResult[]>(`/api/servers/${serverId}/discord/candidates`),
    staleTime: 60_000,
  });

  const needle = query.trim().toLowerCase().replace(/^@/, "");
  const local = useMemo(
    () =>
      (candidates.data ?? []).filter(
        (user) =>
          !needle ||
          user.discordUserId.includes(needle) ||
          user.username.toLowerCase().includes(needle) ||
          (user.globalName ?? "").toLowerCase().includes(needle) ||
          (user.nickname ?? "").toLowerCase().includes(needle),
      ),
    [candidates.data, needle],
  );

  const remote = useQuery({
    queryKey: ["discord-lookup", serverId, debounced],
    queryFn: () => api.get<LookupResult[]>(`/api/servers/${serverId}/discord/lookup?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length >= 2 && !candidates.isLoading && local.length === 0,
  });

  const looksLikeId = /^\d{17,20}$/.test(debounced);
  const shown = local.length ? local : debounced.length >= 2 ? (remote.data ?? []) : [];
  const searching = local.length === 0 && debounced.length >= 2 && remote.isLoading;

  return (
    <div>
      <input
        type="search"
        placeholder="Введите имя или Discord ID"
        aria-label="Имя или Discord ID"
        value={query}
        autoFocus
        onChange={(e) => {
          setQuery(e.target.value);
          onPick(null);
        }}
      />

      <div className="lookup-list mt-2 max-h-88" role="listbox" aria-label="Пользователи">
        {candidates.isLoading || searching ? (
          <p className="lookup-message">{searching ? "Ищем в Discord…" : "Загружаем пользователей…"}</p>
        ) : shown.length === 0 ? (
          <p className="lookup-message">
            {!needle
              ? "Пока некого показать. Найдите человека по имени или вставьте его Discord ID."
              : looksLikeId
                ? "Discord не знает такого пользователя. Проверьте ID."
                : debounced.length < 2
                  ? "Введите ещё пару букв или Discord ID."
                  : "Никого не нашлось. Если человека нет на сервере, вставьте его Discord ID."}
          </p>
        ) : (
          shown.map((user) => {
            const selected = user.discordUserId === value;
            const disabled = user.inStaff && !allowExisting;
            const alias = user.nickname ?? user.globalName;
            return (
              <button
                key={user.discordUserId}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={disabled}
                onClick={() => onPick(user)}
                className="lookup-option"
              >
                {user.avatarUrl ? (
                  <img src={user.avatarUrl} onError={retryAvatar} alt="" className="lookup-avatar" />
                ) : (
                  <span className="lookup-avatar" aria-hidden>
                    {user.username.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="lookup-text">
                  <span className="lookup-name">{user.username}</span>
                  <span className="lookup-meta">
                    ID: {user.discordUserId}
                    {user.unresolved ? " · профиль Discord не получен, сохраним по ID" : ""}
                  </span>
                </span>
                {user.inStaff ? <Tag>уже в составе</Tag> : selected ? <Tag>выбран</Tag> : alias && alias !== user.username ? <span className="lookup-alias">{alias}</span> : null}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export interface LookupResult {
  discordUserId: string;
  username: string;
  globalName: string | null;
  nickname?: string | null;
  avatarUrl: string | null;
  inStaff: boolean;
  unresolved?: boolean;
}
