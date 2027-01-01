import { usePageTitle } from "../api/url-state";
import { useMe } from "../api/hooks";
import ForumIntegrations from "./ParserSettings";
import { DiscordIntegrations } from "./Settings";

// Автоматизация: разделы форума и каналы Discord.
export default function Automation({ serverId }: { serverId: string }) {
  usePageTitle("Автоматизация");
  const me = useMe();
  const scopes = me.data?.servers.find((s) => s.id === serverId)?.scopes ?? [];
  const isDeveloper = Boolean(me.data?.user.isDeveloper);
  const canParser = isDeveloper || scopes.includes("parser.manage");
  const canDiscord = isDeveloper || scopes.includes("settings.manage");

  return (
    <>
      <div className="flex flex-col gap-5">
        {canParser && <ForumIntegrations serverId={serverId} />}
        {canDiscord && <DiscordIntegrations serverId={serverId} />}
      </div>
    </>
  );
}
