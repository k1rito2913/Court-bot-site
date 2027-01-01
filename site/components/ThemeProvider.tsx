"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { readSavedTheme, saveTheme, switchThemeSmoothly, watchSavedTheme, type Theme } from "@court/ui/shared-prefs";
import { runAfterEffect } from "@/lib/ui/run-after-effect";

export type { Theme };

const ThemeContext = createContext<{ theme: Theme; setTheme: (theme: Theme) => void }>({
  theme: "dark",
  setTheme: () => undefined,
});

const isRenderPage = () => location.pathname.startsWith("/render/");

export function readStoredTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark" || attr === "light") return attr;
  return readSavedTheme();
}

const show = (theme: Theme) => document.documentElement.setAttribute("data-theme", theme);

export function ThemeProvider({ children, cookieDomain = null }: { children: React.ReactNode; cookieDomain?: string | null }) {
  const [theme, setThemeState] = useState<Theme>("dark");

  useEffect(() => runAfterEffect(() => setThemeState(readStoredTheme())), []);

  useEffect(
    () =>
      watchSavedTheme((next) => {
        if (isRenderPage()) return;
        show(next);
        setThemeState(next);
      }),
    [],
  );

  function setTheme(next: Theme) {
    switchThemeSmoothly(() =>
      flushSync(() => {
        setThemeState(next);
        show(next);
      }),
    );
    saveTheme(next, cookieDomain);
  }

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
