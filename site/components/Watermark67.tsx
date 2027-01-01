"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { SETTINGS_SIGNAL, watchSharedCookie } from "@court/ui/shared-prefs";
import { runAfterEffect } from "@/lib/ui/run-after-effect";

// Фон «67».
export default function Watermark67() {
  const [enabled, setEnabled] = useState(false);
  const renderPage = usePathname()?.startsWith("/render/") ?? false;

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch("/api/app/settings", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { watermark67?: boolean };
        if (active) setEnabled(Boolean(data.watermark67));
      } catch {
        /* Панель недоступна. */
      }
    };
    const cancelFirst = runAfterEffect(load);
    const timer = window.setInterval(() => void load(), 60_000);
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    const stopSignal = watchSharedCookie(SETTINGS_SIGNAL, () => void load());
    return () => {
      active = false;
      cancelFirst();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      stopSignal();
    };
  }, []);

  if (!enabled || renderPage) return null;

  return (
    <div
      aria-hidden="true"
      className="watermark print:hidden"
    >
      {Array.from({ length: 6 }, (_, index) => (
        <span key={index}>67</span>
      ))}
    </div>
  );
}
