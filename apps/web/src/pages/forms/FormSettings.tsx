import { useState } from "react";
import { UserRow } from "@court/ui/user-chip";
import type { DirectoryChannel, DirectoryRole } from "../../api/types";
import { MemberLookup } from "../../components/DiscordPicker";
import { Button, Checkbox, Field, Modal, Panel } from "../../components/ui";
import { FormTargets } from "./FormTargets";
import { ICONS, Icon, SlugField } from "./parts";
import { SLUG, type BlockedUser, type SettingsDraft } from "./model";

// Настройки формы: название и адрес, отправка в Discord, доступ.
export function FormSettings({
  serverId,
  draft,
  channels,
  roles,
  directoryFailed,
  slugError,
  canSave,
  saving,
  onSave,
  onChange,
}: {
  serverId: string;
  draft: SettingsDraft;
  channels: DirectoryChannel[];
  roles: DirectoryRole[];
  directoryFailed: boolean;
  slugError: string | null;
  canSave: boolean;
  saving: boolean;
  onSave: () => void;
  onChange: (patch: Partial<SettingsDraft>) => void;
}) {
  const [adding, setAdding] = useState(false);
  const slugProblem = slugError ?? (SLUG.test(draft.slug) ? null : "От 3 до 50 символов: латинские буквы, цифры и дефис");

  const block = (user: BlockedUser) => {
    if (!draft.blocked.some((item) => item.discordUserId === user.discordUserId)) onChange({ blocked: [...draft.blocked, user] });
    setAdding(false);
  };

  return (
    <div className="mx-auto flex w-full max-w-8xl flex-col gap-3">
      <Panel title="Основное">
        <div className="max-w-xl space-y-5">
          <Field label="Название" hint={draft.title.trim() ? undefined : "Укажите название формы"}>
            <input maxLength={120} value={draft.title} aria-invalid={!draft.title.trim()} onChange={(e) => onChange({ title: e.target.value })} />
          </Field>
          <SlugField value={draft.slug} error={slugProblem} onChange={(slug) => onChange({ slug })} />
          <p className="caption m-0">После смены адреса прежняя ссылка перестанет открываться.</p>
        </div>
      </Panel>

      <Panel title="Отправка в Discord" description="Каждый ответ сохраняется в панели. Дополнительно его можно отправлять в канал и форум.">
        <div className="max-w-xl">
          {directoryFailed && (
            <p className="alert alert-warn mb-4">Каналы и роли получить не удалось. Проверьте, что бот на сервере, или отправляйте через вебхук.</p>
          )}
          <FormTargets notify={draft.notify} forum={draft.forum} channels={channels} roles={roles} onChange={onChange} />
        </div>
      </Panel>

      <Panel title="Доступ" description="Кто может заполнять форму.">
        <div className="max-w-xl space-y-5">
          <Checkbox
            checked={draft.allowAnonymous}
            label="Разрешить заполнение без авторизации"
            onChange={(allowAnonymous) => onChange({ allowAnonymous })}
          />

          <div>
            <p className="label">Запретить доступ к заполеннию пользователям</p>
            {draft.blocked.length === 0 ? (
              <p className="caption m-0">Список пуст.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {draft.blocked.map((user) => (
                  <li key={user.discordUserId}>
                    <UserRow
                      user={user}
                      action={
                        <button
                          type="button"
                          className="btn-icon hover:text-danger!"
                          title="Вернуть доступ"
                          aria-label={`Вернуть доступ: ${user.username}`}
                          onClick={() => onChange({ blocked: draft.blocked.filter((item) => item.discordUserId !== user.discordUserId) })}
                        >
                          <Icon d={ICONS.close} />
                        </button>
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3">
              <Button onClick={() => setAdding(true)}>
                <Icon d={ICONS.plus} size={15} />
                Добавить пользователя
              </Button>
            </div>
            {draft.allowAnonymous && draft.blocked.length > 0 && (
              <p className="form-hint">Без авторизации запрет действует, только пока человек вошёл через Discord.</p>
            )}
          </div>
        </div>
      </Panel>

      <div>
        <Button variant="primary" disabled={!canSave || saving} onClick={onSave}>
          {saving ? "Сохраняем…" : "Сохранить"}
        </Button>
      </div>

      {adding && (
        <Modal open title="Запретить доступ" description="Выберите пользователя Discord — он не сможет заполнять эту форму." onClose={() => setAdding(false)} footer={<Button onClick={() => setAdding(false)}>Отмена</Button>}>
          <MemberLookup
            serverId={serverId}
            value=""
            allowExisting
            onPick={(user) => {
              if (user) block({ discordUserId: user.discordUserId, username: user.username, globalName: user.globalName, avatarUrl: user.avatarUrl });
            }}
          />
        </Modal>
      )}
    </div>
  );
}
