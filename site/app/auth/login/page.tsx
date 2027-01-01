import { redirect } from "next/navigation";
import { DiscordIcon } from "@court/ui/icons";
import { getViewer } from "@/lib/access";
import { safeNextPath } from "@/lib/safe-url";
import CalendarLink from "@/components/CalendarLink";

export const metadata = { title: "Вход — SA Court" };

// Вход.
export default async function LoginPage(props: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const viewer = await getViewer().catch(() => null);
  if (viewer && viewer.level !== "NONE") redirect(safeNextPath((await props.searchParams)?.next));
  if (viewer) redirect("/no-access");
  const searchParams = await props.searchParams;
  // Адрес возврата проверяем.
  const next = safeNextPath(searchParams?.next, "");
  const href = `/api/auth/discord${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <main className="login-page">
      <div className="login-card">
        <h1 className="login-title mt-2">Необходимо войти в аккаунт</h1>
        {searchParams?.error && <p className="alert alert-danger mt-5">{searchParams.error}</p>}
        <a href={href} className="btn btn-primary btn-discord mt-6 w-full">
          <DiscordIcon />
          Войти через Discord
        </a>
<CalendarLink />
      </div>
    </main>
  );
}
