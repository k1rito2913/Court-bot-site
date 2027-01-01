import Link from "next/link";
import { getViewer } from "@/lib/access";
import { calendarPublicUrl, panelUrl } from "@/lib/env";
import LogoutButton from "./LogoutButton";

export const dynamic = "force-dynamic";

// Нет доступа.
export default async function NoAccessPage() {
  const viewer = await getViewer().catch(() => null);
  const calendar = calendarPublicUrl() || (panelUrl() ? "/calendar" : null);
  return (
    <main className="login-page">
      <div className="login-card">
        <h1 className="login-title mt-2">{viewer?.isJudge ? "Раздел недоступен" : "У вас нет доступа"}</h1>
        <p className="login-text mt-3">
          {viewer
            ? `Напиши лидеру или заместителю лидера, если считаешь, что должен иметь доступ к этой странице`
            : "Войдите через Discord."}
        </p>
        <div className="mt-6 flex justify-center gap-2">
          {viewer?.isJudge && (
            <Link href="/cases" className="btn btn-secondary">
              На главную
            </Link>
          )}
          {calendar && (
            <a href={calendar} className="btn btn-primary">
              Судебный календарь
            </a>
          )}
          <LogoutButton />
        </div>
      </div>
    </main>
  );
}
