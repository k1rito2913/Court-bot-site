import { DiscordIcon } from "@court/ui/icons";
import { usePageTitle } from "../api/url-state";
import { useState } from "react";
import { api, calendarLink } from "../api/client";
import { useAppSettings } from "../components/Watermark";

// Вход через Discord.
export default function Login() {
  usePageTitle("Вход");
  const settings = useAppSettings();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const login = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      const { url } = await api.get<{ url: string }>("/api/auth/discord");
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось начать вход");
      setPending(false);
    }
  };

  return (
    <main className="login-page">
      <div className="login-card">
        <h1 className="login-title mt-2">Необходимо войти в аккаунт</h1>
        {error && <p className="alert alert-danger mt-5">{error}</p>}
        <button type="button" className="btn btn-primary btn-discord mt-6 w-full" onClick={() => void login()} disabled={pending}>
          <DiscordIcon />
          {pending ? "Открываем Discord" : "Войти через Discord"}
        </button>
        <a href={calendarLink(settings.data?.calendarUrl)} className="link-muted mt-5 block text-center text-sm hover:underline">
          Открыть судебный календарь →
        </a>
      </div>
    </main>
  );
}
