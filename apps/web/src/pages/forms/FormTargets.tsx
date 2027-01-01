import type { DirectoryChannel, DirectoryRole } from "../../api/types";
import { TargetFields, type Target } from "../../components/DiscordTarget";
import { Checkbox } from "../../components/ui";

// Куда уходит новый ответ: сообщение в канал и (или) публикация в форуме.
// Способ отправки — тот же, что в «Автоматизации»: бот на сервере или вебхук.
export function FormTargets({
  notify,
  forum,
  channels,
  roles,
  onChange,
}: {
  notify: Target;
  forum: Target;
  channels: DirectoryChannel[];
  roles: DirectoryRole[];
  onChange: (patch: { notify?: Target; forum?: Target }) => void;
}) {
  return (
    <div>
      <p className="caption mb-2">При появлении нового ответа</p>
      <div className="space-y-3">
        <Checkbox checked={notify.enabled} label="Отправлять сообщение в Discord-канал" onChange={(enabled) => onChange({ notify: { ...notify, enabled } })} />
        {notify.enabled && (
          <TargetFields
            kind="TEXT"
            target={notify}
            channels={channels}
            roles={roles}
            channelRequired
            textPlaceholder="Поступил новый ответ"
            textHint="Без текста — только сам ответ"
            onChange={(next) => onChange({ notify: next })}
          />
        )}

        <Checkbox checked={forum.enabled} label="Создавать публикацию в Discord-форуме" onChange={(enabled) => onChange({ forum: { ...forum, enabled } })} />
        {forum.enabled && (
          <TargetFields
            kind="FORUM"
            target={forum}
            channels={channels}
            roles={roles}
            textPlaceholder="Поступил новый ответ"
            textHint="Без текста — только сам ответ"
            onChange={(next) => onChange({ forum: next })}
          />
        )}
      </div>
    </div>
  );
}
