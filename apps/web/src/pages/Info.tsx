
import { usePageTitle } from "../api/url-state";
import { useMe } from "../api/hooks";
import { useToast } from "../components/Toast";
import { PageHeader, Panel } from "../components/ui";
import { AccessPanel } from "./Settings";

// Информация: ссылка для состава и доступ к панели.
export default function Info({ serverId }: { serverId: string }) {
  usePageTitle("Информация");
  const me = useMe();
  const { notify } = useToast();

  const scopes = me.data?.servers.find((s) => s.id === serverId)?.scopes ?? [];
  const isDeveloper = Boolean(me.data?.user.isDeveloper);
  const canSeeAccess =
    isDeveloper ||
    scopes.includes("access.manage") ||
    scopes.includes("settings.manage");

  const siteUrl = me.data?.access.siteUrl ?? null;

  const copy = async (): Promise<void> => {
    if (!siteUrl) return;

    try {
      await navigator.clipboard.writeText(siteUrl);
      notify("Ссылка скопирована");
    } catch {
      notify("Не удалось скопировать ссылку", "error");
    }
  };

  return (
    <>
      <PageHeader title="Информация" />

      <div className="flex flex-col gap-5">
        <Panel
          title="Общий доступ"
          description="По этой ссылке состав сможет получить доступ к документообороту"
        >
          {siteUrl ? (
            <button
              type="button"
              onClick={() => void copy()}
              className="inline-flex max-w-full cursor-pointer items-center gap-2 rounded-lg border border-rule bg-inset px-3 py-2 text-[0.8125rem] text-ink hover:bg-elevated"
            >
              <LinkIcon />
              <span className="min-w-0 truncate">{siteUrl}</span>
            </button>
          ) : (
            <p className="text-muted">Адрес сайта не настроен.</p>
          )}
        </Panel>

        {canSeeAccess && <AccessPanel serverId={serverId} />}
      </div>
    </>
  );
}

function LinkIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-muted"
      aria-hidden
    >
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}
