import { UserChip } from "@court/ui/user-chip";
import { useMe, useMembers } from "../api/hooks";

// Сотрудник, про которого страница знает только id или имя: профиль берём из состава.
// Нет права смотреть состав или человека в нём уже нет — показываем имя без ссылки.
export function MemberChip({ serverId, memberId, name }: { serverId: string; memberId?: string | null; name?: string | null }) {
  const me = useMe();
  const scopes = me.data?.servers.find((server) => server.id === serverId)?.scopes ?? [];
  const allowed = Boolean(me.data?.user.isDeveloper) || scopes.includes("staff.view");
  const members = useMembers(serverId, false, allowed);

  const member = (members.data ?? []).find((item) => (memberId ? item.memberId === memberId : Boolean(name) && (item.displayName ?? item.username) === name));
  return <UserChip user={member ? { ...member, name: name ?? member.displayName ?? member.username } : { name }} fallback="—" />;
}
