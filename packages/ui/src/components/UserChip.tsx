import type { ReactNode } from "react";
import { retryAvatar } from "../avatar";

// Единый вид пользователя в панели и на сайте: аватар и имя, по клику — профиль в Discord.
// Любого пользователя показываем только через UserChip и UserRow.
export interface ChipUser {
  discordUserId?: string | null;
  // Имя по приоритету: name, displayName, globalName, username.
  name?: string | null;
  displayName?: string | null;
  globalName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  isLocalOnly?: boolean | null;
}

const DISCORD_ID = /^\d{17,20}$/;

export const userChipName = (user: ChipUser | null | undefined, fallback = "Система"): string =>
  user?.name?.trim() || user?.displayName?.trim() || user?.globalName?.trim() || user?.username?.trim() || user?.discordUserId || fallback;

export function UserChip({ user, fallback, className = "" }: { user: ChipUser | null | undefined; fallback?: string; className?: string }) {
  const name = userChipName(user, fallback);
  const discordId = user?.discordUserId;

  const content = (
    <>
      {user?.avatarUrl ? (
        <img src={user.avatarUrl} onError={retryAvatar} alt="" className="avatar-person" />
      ) : (
        <span className="avatar-person" aria-hidden>
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="person-row-name">{name}</span>
    </>
  );

  if (discordId && DISCORD_ID.test(discordId) && !user?.isLocalOnly) {
    return (
      <a className={`person-chip ${className}`} href={`https://discord.com/users/${discordId}`} target="_blank" rel="noreferrer">
        {content}
      </a>
    );
  }
  return <span className={`person-chip person-chip-static ${className}`}>{content}</span>;
}

// Пользователь отдельной строкой с действиями справа.
export function UserRow({ user, action, fallback }: { user: ChipUser | null | undefined; action?: ReactNode; fallback?: string }) {
  return (
    <div className="person-row">
      <div className="min-w-0 flex-1">
        <UserChip user={user} fallback={fallback} />
      </div>
      {action}
    </div>
  );
}
