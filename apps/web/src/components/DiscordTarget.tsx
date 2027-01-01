import type { DirectoryChannel, DirectoryRole } from "../api/types";
import { ChannelPicker, RolePicker } from "./DiscordPicker";
import { Field, SegmentedControl } from "./ui";

export const WEBHOOK_URL = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[\w-]{20,}$/;

// Куда отправлять: бот на сервере (канал и роли) или вебхук. Текст — в обоих случаях.
export type Target = {
  enabled: boolean;
  mode: "bot" | "webhook";
  channelId: string | null;
  webhookUrl: string;
  mentions: string[];
  text: string;
};

export const EMPTY_TARGET: Target = { enabled: false, mode: "bot", channelId: null, webhookUrl: "", mentions: [], text: "" };

// Цель из сохранённых полей: вебхук задан — режим «Вебхук», иначе бот.
export const targetFrom = (source: { channelId: string | null; webhookUrl: string | null; mentions?: string[] | null; text: string | null }, enabled: boolean): Target => ({
  enabled,
  mode: source.webhookUrl ? "webhook" : "bot",
  channelId: source.channelId,
  webhookUrl: source.webhookUrl ?? "",
  mentions: source.mentions ?? [],
  text: source.text ?? "",
});

// Цель заполнена: у вебхука верная ссылка, у бота выбран канал (обычный канал без выбора — общий, если он есть).
export const targetReady = (target: Target, kind: "TEXT" | "FORUM", channelRequired = kind === "FORUM"): boolean =>
  !target.enabled || (target.mode === "webhook" ? WEBHOOK_URL.test(target.webhookUrl.trim()) : !channelRequired || Boolean(target.channelId));

// Настройка одной цели: через бота — канал, роли и текст; через вебхук — ссылка и текст.
export function TargetFields({
  kind,
  target,
  channels,
  roles,
  onChange,
  channelRequired = kind === "FORUM",
  textPlaceholder = "Поступило новое обращение",
  textHint = "Без текста — стандартная строка",
}: {
  kind: "TEXT" | "FORUM";
  target: Target;
  channels: DirectoryChannel[];
  roles: DirectoryRole[];
  onChange: (target: Target) => void;
  // Своего канала может не быть только там, где есть общий из «Интеграций с Discord».
  channelRequired?: boolean;
  textPlaceholder?: string;
  textHint?: string;
}) {
  const set = (patch: Partial<Target>) => onChange({ ...target, ...patch });
  const place = kind === "FORUM" ? "форума" : "канала";
  const hookInvalid = target.mode === "webhook" && target.webhookUrl.trim() !== "" && !WEBHOOK_URL.test(target.webhookUrl.trim());
  const emptyChannel = channelRequired ? (kind === "FORUM" ? "Выберите форум" : "Выберите канал") : "Общий канал";

  return (
    <div className="ml-7 space-y-4 pb-1">
      <SegmentedControl
        value={target.mode}
        options={[
          { value: "bot", label: "Бот на сервере" },
          { value: "webhook", label: "Вебхук" },
        ]}
        onChange={(mode) => set({ mode })}
      />

      {target.mode === "bot" ? (
        <>
          <Field label={kind === "FORUM" ? "Форум" : "Канал"} hint={channelRequired ? undefined : "Без своего канала — в общий из «Интеграций с Discord»"}>
            <ChannelPicker
              channels={channels}
              value={target.channelId ?? ""}
              only={kind}
              placeholder={emptyChannel}
              emptyLabel={channelRequired ? "Не выбран" : "Общий канал"}
              onChange={(channelId) => set({ channelId: channelId || null })}
            />
          </Field>
          <Field label="Упоминать роли">
            <RolePicker
              roles={roles}
              value={target.mentions.filter((m) => m.startsWith("role:")).map((m) => m.slice(5))}
              onChange={(roleIds) => set({ mentions: roleIds.map((id) => `role:${id}`) })}
            />
          </Field>
        </>
      ) : (
        <Field
          label="URL вебхука"
          hint={hookInvalid ? "Нужна ссылка вида https://discord.com/api/webhooks/…" : `Создайте вебхук в настройках нужного ${place} в разделе «Интеграции»`}
        >
          <input
            placeholder="https://discord.com/api/webhooks/…"
            value={target.webhookUrl}
            onChange={(e) => set({ webhookUrl: e.target.value })}
          />
        </Field>
      )}

      <Field
        label="Текст"
        hint={
          target.mode === "webhook"
            ? "Будем отправлять вместе с уведомлением. Можно вставлять упоминания ролей в формате <@&ID>"
            : `Будем отправлять вместе с уведомлением после упоминаний. ${textHint}`
        }
      >
        <textarea
          rows={3}
          maxLength={1000}
          placeholder={target.mode === "webhook" ? `<@&ID> <@&ID> — ${textPlaceholder.toLowerCase()}` : textPlaceholder}
          value={target.text}
          onChange={(e) => set({ text: e.target.value })}
        />
      </Field>
    </div>
  );
}
