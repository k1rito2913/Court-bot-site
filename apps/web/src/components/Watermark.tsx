import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { SETTINGS_SIGNAL, watchSharedCookie, writeSharedCookie } from "@court/ui/shared-prefs";
import { api } from "../api/client";
import { setThemeCookieDomain } from "../theme";

export interface AppSettings {
  watermark67: boolean;
  calendarUrl?: string | null;
  // Адрес публичных форм, например https://forms.example.com.
  formsUrl?: string | null;
  cookieDomain?: string | null;
}

export const APP_SETTINGS_KEY = ["app-settings"] as const;

export const useAppSettings = () =>
  useQuery({
    queryKey: APP_SETTINGS_KEY,
    queryFn: () => api.get<AppSettings>("/api/app/settings"),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });

const SETTINGS_CHANNEL = "court-app-settings";

export function announceAppSettingsChanged(cookieDomain?: string | null): void {
  writeSharedCookie(SETTINGS_SIGNAL, String(Date.now()), cookieDomain);
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(SETTINGS_CHANNEL);
  channel.postMessage("changed");
  channel.close();
}

// Общие настройки оформления.
export function SharedPrefsSync() {
  const settings = useAppSettings();
  const client = useQueryClient();
  const domain = settings.data?.cookieDomain;

  useEffect(() => setThemeCookieDomain(domain), [domain]);

  useEffect(() => {
    const refresh = () => void client.invalidateQueries({ queryKey: APP_SETTINGS_KEY });
    const stopCookie = watchSharedCookie(SETTINGS_SIGNAL, refresh);
    if (typeof BroadcastChannel === "undefined") return stopCookie;
    const channel = new BroadcastChannel(SETTINGS_CHANNEL);
    channel.onmessage = refresh;
    return () => {
      stopCookie();
      channel.close();
    };
  }, [client]);

  return null;
}

// Фон «67».
export function Watermark67() {
  const settings = useAppSettings();
  if (!settings.data?.watermark67) return null;

  return (
    <div aria-hidden="true" className="watermark">
      {Array.from({ length: 6 }, (_, index) => (
        <span key={index}>67</span>
      ))}
    </div>
  );
}
